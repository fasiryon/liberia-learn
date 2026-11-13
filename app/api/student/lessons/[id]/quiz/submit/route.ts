// route-policy: auth=session; scope=tenant; authority=student-membership; rationale=scores only the authenticated learner's own sealed quiz session; client attempt IDs are replayed only for the same learner
import { NextRequest, NextResponse } from "next/server";

import { generateLessonGapAnalysis } from "@/lib/ai/lessonQuiz";
import { requireRole } from "@/lib/auth";
import type { Prisma } from "@prisma/client";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { awardLessonQuizCertificates } from "@/lib/certificates/certificateService";
import { prisma } from "@/lib/db";
import { resolveActionsOnQuizPass } from "@/lib/intelligence/actionEngine";
import { tagMisconception } from "@/lib/intelligence/misconceptions";
import { recordPerformanceEvent } from "@/lib/intelligence/recordPerformanceEvent";
import { resolveScheduledLessonContext } from "@/lib/student/resolveScheduledLessonContext";
import { assertLessonQuizReplayMatches, findRecordedLessonQuizAttempt as findRecordedAttempt, lessonQuizConsumptionId, lessonQuizMasteryPersisted, recordLessonQuizAttempt } from "@/lib/grading/recordLessonQuizAttempt";
import { openLessonQuizSession } from "@/lib/grading/lessonQuizSession";
import { CLIENT_ATTEMPT_ID_PATTERN } from "@/lib/offline/attemptId";

type QuizSubmissionBody = {
  quizId?: string;
  answers?: Array<{
    questionId?: string;
    selectedIndex?: number;
  }>;
  startedAt?: string;
  clientAttemptId?: string;
};


type StoredEvaluation = {
  questions?: Array<{ id: string; question: string; correctIndex: number; explanation: string }>;
  score?: number;
  correctCount?: number;
  totalQuestions?: number;
  gapAnalysis?: unknown;
  gapAnalysisError?: string | null;
};

/** Replays an attempt already recorded under the client's attempt ID (a lost
 * response, a retry after restart, or an offline copy that synced first). No
 * new evidence, mastery update, or certificate is produced. */
function replayRecordedAttempt(attempt: { id: string; score: number | null; status: string | null; evaluation: unknown; rawResponse: unknown }) {
  if (attempt.score === null || attempt.status === "offline_pending_review") {
    return NextResponse.json({
      attemptId: attempt.id,
      replayed: true,
      pendingReview: true,
      score: 0,
      scorePercent: 0,
      correctCount: 0,
      totalQuestions: 0,
      explanations: [],
      gapAnalysis: null,
      gapAnalysisError: null,
      congratulatoryMessage: null,
      adaptive: { masteryUpdated: false },
    });
  }
  const evaluation = (attempt.evaluation ?? {}) as StoredEvaluation;
  const submitted = ((attempt.rawResponse as { answers?: Array<{ questionId: string; selectedIndex: number }> } | null)?.answers) ?? [];
  const questions = evaluation.questions ?? [];
  return NextResponse.json({
    attemptId: attempt.id,
    replayed: true,
    score: attempt.score,
    scorePercent: Math.round(attempt.score * 100),
    correctCount: evaluation.correctCount ?? 0,
    totalQuestions: evaluation.totalQuestions ?? questions.length,
    explanations: questions.map((question) => ({
      questionId: question.id,
      question: question.question,
      explanation: question.explanation,
      correctIndex: question.correctIndex,
      selectedIndex: submitted.find((answer) => answer.questionId === question.id)?.selectedIndex ?? null,
      options: [],
    })),
    gapAnalysis: evaluation.gapAnalysis ?? null,
    gapAnalysisError: evaluation.gapAnalysisError ?? null,
    congratulatoryMessage: null,
    adaptive: { masteryUpdated: lessonQuizMasteryPersisted(attempt.evaluation) },
  });
}

function normalizeSubmission(body: QuizSubmissionBody) {
  if (
    !body || typeof body !== "object" || Array.isArray(body) ||
    typeof body.quizId !== "string" ||
    !Array.isArray(body.answers) ||
    body.answers.length !== 5
  ) {
    throw Object.assign(new Error("invalid_payload"), { status: 400 });
  }

  const answers = body.answers.map((answer) => {
    if (typeof answer?.questionId !== "string" || !Number.isInteger(answer?.selectedIndex)) {
      throw Object.assign(new Error("invalid_answer"), { status: 400 });
    }

    return {
      questionId: answer.questionId,
      selectedIndex: Number(answer.selectedIndex),
    };
  });

  if (body.clientAttemptId !== undefined && (typeof body.clientAttemptId !== "string" || !CLIENT_ATTEMPT_ID_PATTERN.test(body.clientAttemptId))) {
    throw Object.assign(new Error("invalid_client_attempt_id"), { status: 400 });
  }

  return {
    quizId: body.quizId,
    answers,
    startedAt: typeof body.startedAt === "string" ? body.startedAt : null,
    clientAttemptId: typeof body.clientAttemptId === "string" ? body.clientAttemptId.toLowerCase() : null,
  };
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireRole("STUDENT");
    const submission = normalizeSubmission((await req.json()) as QuizSubmissionBody);
    const lesson = await resolveScheduledLessonContext(user, params.id);
    // Idempotency precedes the one-shot quiz session: a retried request whose
    // first response was lost must replay, not fail or record twice.
    if (submission.clientAttemptId) {
      const recorded = await findRecordedAttempt(submission.clientAttemptId);
      if (recorded) {
        assertLessonQuizReplayMatches(recorded, { userId: user.id, lesson, quizId: submission.quizId, answers: submission.answers });
        return replayRecordedAttempt(recorded);
      }
    }
    const rawSessionToken = req.cookies.get("lesson_quiz_session")?.value ?? "";
    const session = openLessonQuizSession(rawSessionToken, user.id, params.id);
    if (!session || session.quizId !== submission.quizId) {
      throw Object.assign(new Error("quiz_session_invalid_or_expired"), { status: 400 });
    }
    if (session.contentId !== lesson.contentId) {
      throw Object.assign(new Error("quiz_context_changed"), { status: 409 });
    }
    const submittedQuestionIds = new Set(submission.answers.map((answer) => answer.questionId));
    if (
      submittedQuestionIds.size !== session.questions.length ||
      !session.questions.every((question) => submittedQuestionIds.has(question.id))
    ) {
      throw Object.assign(new Error("invalid_quiz_answers"), { status: 400 });
    }

    const questionMap = new Map(
      session.questions.map((question) => [question.id, question] as const)
    );
    const evaluatedAnswers = submission.answers.map((answer) => {
      const question = questionMap.get(answer.questionId);
      if (!question || answer.selectedIndex < 0 || answer.selectedIndex >= question.options.length) {
        throw Object.assign(new Error("question_not_found"), { status: 400 });
      }

      return {
        ...answer,
        question,
        isCorrect: answer.selectedIndex === question.correctIndex,
      };
    });

    const correctCount = evaluatedAnswers.filter((answer) => answer.isCorrect).length;
    const score = correctCount / Math.max(evaluatedAnswers.length, 1);
    const incorrectAnswers = evaluatedAnswers
      .filter((answer) => !answer.isCorrect)
      .map((answer) => ({
        questionId: answer.questionId,
        question: answer.question.question,
        selectedIndex: answer.selectedIndex,
        selectedOption: answer.question.options[answer.selectedIndex] ?? "No answer",
        correctIndex: answer.question.correctIndex,
        correctOption:
          answer.question.options[answer.question.correctIndex] ?? "Unknown answer",
        explanation: answer.question.explanation,
      }));

    let recorded: Awaited<ReturnType<typeof recordLessonQuizAttempt>>;
    try {
      recorded = await recordLessonQuizAttempt({ user, lesson, quizId: submission.quizId,
        clientAttemptId: submission.clientAttemptId, consumptionId: lessonQuizConsumptionId(rawSessionToken),
        answers: submission.answers, questions: session.questions, score, correctCount, incorrectAnswers });
    } catch (error) {
      if ((error as { code?: string })?.code === "P2002" && submission.clientAttemptId) {
        const prior = await findRecordedAttempt(submission.clientAttemptId);
        if (prior) {
          assertLessonQuizReplayMatches(prior, { userId: user.id, lesson, quizId: submission.quizId, answers: submission.answers });
          return replayRecordedAttempt(prior);
        }
      }
      throw error;
    }
    if (recorded.replayed) return replayRecordedAttempt(recorded.attempt);
    const assessmentAttempt = recorded.attempt;

    // Optional AI review is requested only by the transaction's new issuer,
    // after its durable score/mastery commit. A retry cannot spend again.
    let gapAnalysis = null;
    let gapAnalysisError: string | null = null;
    if (incorrectAnswers.length > 0) {
      try {
        gapAnalysis = await generateLessonGapAnalysis(
          {
            lessonTitle: lesson.title,
            lessonContent: lesson.body,
            subject: lesson.subject,
            gradeLevel: lesson.grade,
            incorrectAnswers: incorrectAnswers.map((answer) => ({
              question: answer.question,
              selectedOption: answer.selectedOption,
              correctOption: answer.correctOption,
              explanation: answer.explanation,
            })),
          },
          {
            route: "/api/student/lessons/[id]/quiz/submit",
            feature: "curriculum",
            schoolId: lesson.schoolId,
            userId: user.id,
            studentId: lesson.studentId,
            subject: lesson.subject,
            contentId: lesson.contentId,
            lessonId: lesson.scheduledWorkId,
            requestType: "lesson_quiz_gap_analysis",
            assessmentVersion: "sprint11.lesson_quiz.v1",
            metadata: {
              incorrectCount: incorrectAnswers.length,
            },
          }
        );
      } catch {
        gapAnalysisError =
          "We could not generate your review notes right now. Please re-read the lesson and try again.";
      }
    }

    if (gapAnalysis !== null || gapAnalysisError !== null) {
      try {
        await prisma.assessmentAttempt.update({ where: { id: assessmentAttempt.id }, data: {
          evaluation: { ...(assessmentAttempt.evaluation as Prisma.InputJsonObject), gapAnalysis, gapAnalysisError },
        } });
      } catch {
        gapAnalysis = null;
        gapAnalysisError = "Review notes could not be saved. Your quiz result is recorded.";
      }
    }

    const durationSeconds = submission.startedAt
      ? Math.max(
          0,
          Math.round(
            (Date.now() - new Date(submission.startedAt).getTime()) / 1000
          )
        )
      : 0;

    if (incorrectAnswers.length > 0) {
      await tagMisconception({
        studentId: lesson.studentId,
        schoolId: lesson.schoolId,
        subject: lesson.subject,
        strandKey: lesson.contentId,
        assessmentAttemptId: assessmentAttempt.id,
        taggedByUserId: user.id,
        categoryCode: "lesson_quiz_incorrect_response",
        categoryLabel: "Lesson Quiz Incorrect Response",
        categoryDescription: "Incorrect response pattern captured from a lesson-end quiz.",
        confidence: incorrectAnswers.length / session.questions.length,
        evidence: {
          contentId: lesson.contentId,
          incorrectQuestionIds: incorrectAnswers.map((answer) => answer.questionId),
          missedConcepts: gapAnalysis?.missedConcepts?.map((concept) => concept.concept) ?? [],
        },
        createCategoryIfMissing: true,
      });
    }

    void recordPerformanceEvent({
      studentId: lesson.studentId,
      schoolId: lesson.schoolId,
      subject: lesson.subject,
      gradeLevel: lesson.grade,
      eventType: "quiz",
      score,
      durationSeconds,
      attempts: 1,
      aiAssistUsed: true,
      lessonId: lesson.scheduledWorkId,
    }).catch(() => null);

    resolveActionsOnQuizPass(lesson.studentId, lesson.scheduledWorkId, score).catch(() => null);

    const certificateAwards = await awardLessonQuizCertificates({
      studentId: lesson.studentId,
      studentUserId: user.id,
      schoolId: lesson.schoolId,
      classId: lesson.classId,
      subject: lesson.subject,
      scheduledWorkId: lesson.scheduledWorkId,
      contentId: lesson.contentId,
      lessonTitle: lesson.title,
      actingUserId: user.id,
      quizScore: score,
    });

    const response = NextResponse.json({
      attemptId: assessmentAttempt.id,
      score,
      scorePercent: Math.round(score * 100),
      correctCount,
      totalQuestions: session.questions.length,
      explanations: session.questions.map((question) => ({
        questionId: question.id,
        question: question.question,
        explanation: question.explanation,
        correctIndex: question.correctIndex,
        selectedIndex:
          submission.answers.find((answer) => answer.questionId === question.id)
            ?.selectedIndex ?? null,
        options: question.options,
      })),
      gapAnalysis,
      gapAnalysisError,
      congratulatoryMessage:
        score === 1
          ? "Excellent work. You answered every question correctly."
          : null,
      certificates: certificateAwards,
      // This flag reflects the committed formative adaptive estimate.
      adaptive: { masteryUpdated: lessonQuizMasteryPersisted(assessmentAttempt.evaluation) },
    });
    response.cookies.set("lesson_quiz_session", "", { path: `/api/student/lessons/${params.id}/quiz/submit`, maxAge: 0 });
    return response;
  } catch (error) {
    return handleApiError(error);
  }
}
