// route-policy: auth=session; scope=tenant; authority=teacher-class; rationale=assigns a lesson the school may use, only to a class the teacher teaches in their own school
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { LESSON_RECORD_SELECT, schoolMayUseLesson } from "@/lib/teacher/lessonAccess";

const BodySchema = z.object({
  classId: z.string().min(1),
  scheduledFor: z.string().datetime().optional(),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { contentId: string } }
) {
  const traceId = randomUUID();
  try {
    const user = await requireRole("TEACHER");
    const body = BodySchema.parse(await req.json());

    const lesson = await prisma.curriculumContent.findUnique({
      where: { contentId: params.contentId },
      select: { ...LESSON_RECORD_SELECT, editReviewStatus: true },
    });
    if (!lesson || (user.schoolId && !(await schoolMayUseLesson(user, lesson)))) return NextResponse.json({ error: "not_found" }, { status: 404 });
    if (lesson.editReviewStatus !== "APPROVED") {
      return NextResponse.json({ error: "lesson_not_approved" }, { status: 403 });
    }

    // Only a class this teacher teaches, in their own school.
    const targetClass = user.schoolId
      ? await prisma.class.findFirst({ where: { id: body.classId, schoolId: user.schoolId, teacherId: user.id }, select: { id: true } })
      : null;
    if (!targetClass) return NextResponse.json({ error: "class_not_in_school" }, { status: 403 });

    try {
      const assignment = await prisma.teacherLessonAssignment.create({
        data: {
          id: randomUUID(),
          contentId: params.contentId,
          classId: body.classId,
          assignedById: user.id,
          scheduledFor: body.scheduledFor ? new Date(body.scheduledFor) : null,
        },
      });
      return NextResponse.json({ id: assignment.id, contentId: assignment.contentId, classId: assignment.classId });
    } catch (err: any) {
      if (err?.code === "P2002") {
        return NextResponse.json({ error: "already_assigned" }, { status: 409 });
      }
      throw err;
    }
  } catch (error) {
    return handleApiError(error, {
      route: `/api/teacher/lessons/${params.contentId}/assign`,
      method: "POST",
      requestId: traceId,
    });
  }
}
