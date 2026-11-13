import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { logAuditRequired } from "@/lib/audit";
import { logLearningEvent } from "@/lib/events/logLearningEvent";
import { buildSkillKey, recordAnswer } from "@/lib/adaptive/updateMastery";
import { resolveScheduledLessonContext, type ScheduledLessonContext } from "@/lib/student/resolveScheduledLessonContext";

const SOURCE = "student.lesson.quiz.submit";
const SELECT = { id: true, userId: true, studentId: true, schoolId: true, classId: true, assessmentId: true, source: true, score: true, status: true, evaluation: true, rawResponse: true, metadata: true } satisfies Prisma.AssessmentAttemptSelect;
type Answer = { questionId: string; selectedIndex: number };
type Question = { id: string; question: string; options: string[]; correctIndex: number; explanation: string };
type RecordedAttempt = Prisma.AssessmentAttemptGetPayload<{ select: typeof SELECT }>;
type Intent = { userId: string; lesson: ScheduledLessonContext; quizId: string; answers: Answer[] };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function answersIdentity(value: unknown): string | null {
  if (!Array.isArray(value) || value.some(answer => typeof answer?.questionId !== "string" || !Number.isInteger(answer?.selectedIndex))) return null;
  return JSON.stringify(value.map(answer => ({ questionId: answer.questionId, selectedIndex: answer.selectedIndex })).sort((a, b) => a.questionId < b.questionId ? -1 : a.questionId > b.questionId ? 1 : 0));
}

export function assertLessonQuizReplayMatches(attempt: RecordedAttempt, intent: Intent): void {
  const metadata = object(attempt.metadata);
  const pendingOffline = attempt.status === "offline_pending_review" && attempt.source === "offline.sync";
  const contextMatches = pendingOffline
    ? metadata.contentId === intent.lesson.contentId
    : attempt.source === SOURCE && attempt.status === "completed" && attempt.classId === intent.lesson.classId && metadata.scheduledWorkId === intent.lesson.scheduledWorkId && metadata.contentId === intent.lesson.contentId;
  if (attempt.userId !== intent.userId || attempt.studentId !== intent.lesson.studentId ||
      attempt.schoolId !== intent.lesson.schoolId || attempt.assessmentId !== intent.quizId || !contextMatches ||
      answersIdentity(object(attempt.rawResponse).answers) !== answersIdentity(intent.answers)) {
    throw Object.assign(new Error("quiz_attempt_replay_conflict"), { status: 409 });
  }
}

export async function findRecordedLessonQuizAttempt(id: string) {
  return prisma.assessmentAttempt.findUnique({ where: { id }, select: SELECT });
}

export function lessonQuizMasteryPersisted(evaluation: unknown): boolean {
  return object(object(evaluation).adaptive).masteryUpdated === true;
}

/** The sealed bytes identify one server-issued intent. Decode first so padding
 * or another equivalent base64 encoding cannot bypass its consumption key. */
export function lessonQuizConsumptionId(token: string): string {
  return `lesson-quiz:${createHash("sha256").update(Buffer.from(token, "base64url")).digest("hex")}`;
}

/** Existing legacy formative persistence, now in one transaction. This neither
 * admits governed mastery evidence nor creates an official academic result. */
export async function recordLessonQuizAttempt(input: {
  user: { id: string; schoolId?: string | null };
  lesson: ScheduledLessonContext;
  quizId: string;
  clientAttemptId: string | null;
  consumptionId: string;
  answers: Answer[];
  questions: Question[];
  score: number;
  correctCount: number;
  incorrectAnswers: Prisma.InputJsonValue[];
}) {
  return prisma.$transaction(async tx => {
    // Bounded in-flight duplicates wait for the first transaction. The event's
    // primary key below additionally enforces one durable consumption in SQL.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${input.consumptionId}, 0))`;
    const lesson = await resolveScheduledLessonContext(input.user, input.lesson.scheduledWorkId, tx);
    if (lesson.studentId !== input.lesson.studentId || lesson.schoolId !== input.lesson.schoolId || lesson.classId !== input.lesson.classId || lesson.contentId !== input.lesson.contentId) {
      throw Object.assign(new Error("quiz_context_changed"), { status: 409 });
    }
    const intent = { userId: input.user.id, lesson, quizId: input.quizId, answers: input.answers };
    const recorded = await tx.assessmentAttempt.findFirst({ where: { sourceEventId: input.consumptionId }, select: SELECT });
    if (recorded) { assertLessonQuizReplayMatches(recorded, intent); return { attempt: recorded, replayed: true }; }
    if (input.clientAttemptId) {
      const clientRecorded = await tx.assessmentAttempt.findUnique({ where: { id: input.clientAttemptId }, select: SELECT });
      if (clientRecorded) { assertLessonQuizReplayMatches(clientRecorded, intent); return { attempt: clientRecorded, replayed: true }; }
    }
    const evaluation = {
      questions: input.questions.map(({ id, question, correctIndex, explanation }) => ({ id, question, correctIndex, explanation })),
      incorrectAnswers: input.incorrectAnswers, score: input.score, correctCount: input.correctCount,
      totalQuestions: input.questions.length, gapAnalysis: null, gapAnalysisError: null,
    };
    const attempt = await tx.assessmentAttempt.create({ data: {
      ...(input.clientAttemptId ? { id: input.clientAttemptId } : {}),
      assessmentId: input.quizId, studentId: lesson.studentId, userId: input.user.id,
      schoolId: lesson.schoolId, classId: lesson.classId, subject: lesson.subject, grade: lesson.grade,
      attemptNumber: 1, status: "completed", score: input.score, maxScore: 1, aiAssisted: true,
      rawResponse: { answers: input.answers }, evaluation,
      metadata: { scheduledWorkId: lesson.scheduledWorkId, contentId: lesson.contentId, assessmentVersion: "sprint11.lesson_quiz.v1" },
      source: SOURCE, sourceEventId: input.consumptionId, submittedAt: new Date(),
    }, select: { id: true } });
    const answerById = new Map(input.answers.map(answer => [answer.questionId, answer]));
    await tx.assessmentAttemptDetail.createMany({ data: input.questions.map((question, questionIdx) => {
      const answer = answerById.get(question.id)!;
      return { attemptId: attempt.id, questionIdx, questionText: question.question,
        selectedAnswer: question.options[answer.selectedIndex], correctAnswer: question.options[question.correctIndex], isCorrect: answer.selectedIndex === question.correctIndex };
    }) });
    const content = await tx.curriculumContent.findUnique({ where: { contentId: lesson.contentId }, select: { subject: true, grade: true, unitId: true, contentId: true } });
    let masteryUpdated = false;
    if (content) {
      const skillKey = buildSkillKey(content);
      // Distinct sessions for the same skill must not lose EMA updates.
      const masteryLock = `adaptive-mastery:${lesson.studentId}:${skillKey}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${masteryLock}, 0))`;
      for (const question of input.questions) await recordAnswer({ studentId: lesson.studentId, skillKey, correct: answerById.get(question.id)!.selectedIndex === question.correctIndex }, tx);
      masteryUpdated = true;
    }
    const result = await tx.assessmentAttempt.update({ where: { id: attempt.id }, data: { evaluation: { ...evaluation, adaptive: { masteryUpdated } } }, select: SELECT });
    await logAuditRequired({ userId: input.user.id, schoolId: lesson.schoolId, action: "student.lesson.quiz.submitted", resourceType: "lesson_quiz_attempt", resourceId: attempt.id,
      details: { scheduledWorkId: lesson.scheduledWorkId, contentId: lesson.contentId, score: input.score, incorrectCount: input.incorrectAnswers.length } }, tx);
    await logLearningEvent({ eventId: input.consumptionId, schoolId: lesson.schoolId, classId: lesson.classId, userId: input.user.id, studentId: lesson.studentId,
      actor: { type: "user", id: input.user.id, role: "STUDENT" }, target: { type: "assessment_attempt", id: attempt.id }, eventType: "lesson.quiz.submitted",
      source: "/api/student/lessons/[id]/quiz/submit", contentId: lesson.contentId, lessonId: lesson.scheduledWorkId, subject: lesson.subject, grade: lesson.grade,
      versionRefs: { assessmentVersion: "sprint11.lesson_quiz.v1" }, metadata: { score: input.score, incorrectCount: input.incorrectAnswers.length }, qualityMarkers: { aiAssisted: true },
    }, { throwOnError: true, client: tx });
    return { attempt: result, replayed: false };
  }, { maxWait: 5000, timeout: 10000 });
}
