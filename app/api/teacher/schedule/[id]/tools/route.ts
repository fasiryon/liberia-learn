// route-policy: auth=session; scope=record; authority=class-teacher-subject-coteacher-or-school-admin; rationale=a scheduled lesson's tools are for whoever may teach it, decided by lib/authz/classAuthority for the lesson's class and subject
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { maySupportLesson, NOT_ASSIGNED } from "@/lib/teacher/scheduleAccess";
import { prisma } from "@/lib/db";
import { isToolkitLessonIntegrationEnabled } from "@/lib/serverFlags";
import { getToolsForLesson } from "@/lib/toolkit/toolRegistry";

export const dynamic = "force-dynamic";

/**
 * GET /api/teacher/schedule/[id]/tools
 * Part 6: Returns required, optional, and contextual tools for a scheduled lesson.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  if (!isToolkitLessonIntegrationEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const { id } = params;

    const sw = await prisma.scheduledWork.findUnique({
      where: { id },
      include: {
        content: {
          select: {
            grade: true,
            subject: true,
            deliveryProfile: true,
            payload: true,
          },
        },
      },
    });

    if (!sw || !(await maySupportLesson(user, sw.classId, sw.content?.subject))) {
      return NextResponse.json(NOT_ASSIGNED, { status: 403 });
    }

    const { grade, subject, deliveryProfile } = sw.content;
    const profile = deliveryProfile as any;
    const toolsRequired = profile?.toolsRequired ?? undefined;
    const lessonType = "lesson";

    const result = getToolsForLesson(subject, grade, lessonType, toolsRequired);

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Failed to get tools" },
      { status: err?.status ?? 500 }
    );
  }
}
