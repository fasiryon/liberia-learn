// route-policy: auth=session; scope=record; authority=maker-or-scheduled-class-teacher; rationale=opens a lesson for its maker, or for a teacher whose own-school class has it scheduled
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { canEditLesson, canOpenLesson, LESSON_RECORD_SELECT } from "@/lib/teacher/lessonAccess";

export async function GET(
  _req: NextRequest,
  { params }: { params: { contentId: string } }
) {
  const traceId = randomUUID();
  try {
    const user = await requireRole("TEACHER");

    const lesson = await prisma.curriculumContent.findUnique({
      where: { id: params.contentId },
      select: {
        ...LESSON_RECORD_SELECT,
        title: true,
        editReviewStatus: true,
        lessonVersion: true,
        learningObjectives: true,
      },
    });

    if (!lesson || !(await canOpenLesson(user, lesson))) {
      return NextResponse.json({ error: "Lesson not found" }, { status: 404 });
    }

    const payload = lesson.payload as Record<string, unknown>;
    const bodyHtml =
      typeof payload?.body === "string" ? payload.body : "";

    return NextResponse.json({
      id: lesson.id,
      contentId: lesson.contentId,
      title: lesson.title,
      bodyHtml,
      canEdit: canEditLesson(user, lesson),
      editReviewStatus: lesson.editReviewStatus,
      lessonVersion: lesson.lessonVersion,
      learningObjectives: Array.isArray(lesson.learningObjectives) ? lesson.learningObjectives : [],
    });
  } catch (error) {
    return handleApiError(error, {
      route: `/api/teacher/lessons/${params.contentId}/detail`,
      method: "GET",
      requestId: traceId,
    });
  }
}
