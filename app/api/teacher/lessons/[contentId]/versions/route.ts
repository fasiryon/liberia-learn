// route-policy: auth=session; scope=record; authority=maker-in-own-school; rationale=lists the version history only to the teacher who may change the lesson
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { editRefusal, LESSON_RECORD_SELECT } from "@/lib/teacher/lessonAccess";

export async function GET(
  _req: NextRequest,
  { params }: { params: { contentId: string } }
) {
  const traceId = randomUUID();
  try {
    const user = await requireRole("TEACHER");

    const lesson = await prisma.curriculumContent.findUnique({
      where: { id: params.contentId },
      select: LESSON_RECORD_SELECT,
    });

    const refusal = editRefusal(user, lesson);
    if (!lesson || refusal) return NextResponse.json(refusal!.body, { status: refusal!.status });

    const versions = await prisma.lessonVersion.findMany({
      where: { lessonId: lesson.id },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        bodyHtml: true,
        metadata: true,
        createdAt: true,
        author: { select: { id: true, name: true } },
      },
    });

    return NextResponse.json({ versions });
  } catch (error) {
    return handleApiError(error, {
      route: `/api/teacher/lessons/${params.contentId}/versions`,
      method: "GET",
      requestId: traceId,
    });
  }
}
