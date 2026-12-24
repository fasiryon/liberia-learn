// route-policy: auth=session; scope=tenant; authority=student-membership; rationale=issues a quiz only for the authenticated learner's resolved lesson and seals its content identity
import { NextRequest, NextResponse } from "next/server";

import { generateLessonQuiz } from "@/lib/ai/lessonQuiz";
import { requireRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { checkAiRateLimit } from "@/lib/ai/rateLimitGuard";
import { getRateLimitHeaders, rateLimitExceededResponse } from "@/lib/rateLimit";
import { logLearningEvent } from "@/lib/events/logLearningEvent";
import { resolveScheduledLessonContext } from "@/lib/student/resolveScheduledLessonContext";
import { projectQuizForLearner, sealLessonQuizSession } from "@/lib/grading/lessonQuizSession";

export async function POST(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireRole("STUDENT");
    const rateLimit = await checkAiRateLimit({
      userId: user.id,
      role: user.role,
      endpoint: `/api/student/lessons/${params.id}/quiz`,
      schoolId: user.schoolId ?? undefined,
    });
    if (!rateLimit.allowed) {
      return rateLimitExceededResponse(rateLimit);
    }

    const lesson = await resolveScheduledLessonContext(user, params.id);
    const quiz = await generateLessonQuiz(
      {
        lessonTitle: lesson.title,
        lessonContent: lesson.body,
        subject: lesson.subject,
        gradeLevel: lesson.grade,
        preAuthoredQuestions: lesson.lessonQuizQuestions,
      },
      {
        route: "/api/student/lessons/[id]/quiz",
        feature: "curriculum",
        schoolId: lesson.schoolId,
        userId: user.id,
        studentId: lesson.studentId,
        subject: lesson.subject,
        contentId: lesson.contentId,
        lessonId: lesson.scheduledWorkId,
        requestType: "lesson_quiz_generation",
        assessmentVersion: "sprint11.lesson_quiz.v1",
        metadata: {
          questionCount: 5,
        },
      }
    );

    await logAudit({
      userId: user.id,
      schoolId: lesson.schoolId,
      action: "student.lesson.quiz.generated",
      resourceType: "lesson_quiz",
      resourceId: quiz.quizId,
      details: {
        scheduledWorkId: lesson.scheduledWorkId,
        contentId: lesson.contentId,
        subject: lesson.subject,
      },
    });

    await logLearningEvent({
      schoolId: lesson.schoolId,
      classId: lesson.classId,
      userId: user.id,
      studentId: lesson.studentId,
      actor: { type: "user", id: user.id, role: "STUDENT" },
      target: { type: "lesson_quiz", id: quiz.quizId },
      eventType: "lesson.quiz.generated",
      source: "/api/student/lessons/[id]/quiz",
      contentId: lesson.contentId,
      lessonId: lesson.scheduledWorkId,
      subject: lesson.subject,
      grade: lesson.grade,
      versionRefs: {
        assessmentVersion: "sprint11.lesson_quiz.v1",
      },
      metadata: {
        questionCount: quiz.questions.length,
      },
    });

    const response = NextResponse.json({
      quizId: quiz.quizId,
      questions: projectQuizForLearner(quiz.questions),
    }, {
      headers: getRateLimitHeaders(rateLimit),
    });
    response.cookies.set("lesson_quiz_session", sealLessonQuizSession({
      lessonId: params.id,
      contentId: lesson.contentId,
      quizId: quiz.quizId,
      questions: quiz.questions,
      userId: user.id,
    }), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: `/api/student/lessons/${params.id}/quiz/submit`, maxAge: 2 * 60 * 60 });
    return response;
  } catch (error: any) {
    return NextResponse.json(
      {
        error:
          error?.message === "invalid_ai_json"
            ? "We could not generate your quiz right now. Please try again."
            : error?.message ?? "Failed to generate quiz",
      },
      { status: error?.status ?? 500 }
    );
  }
}
