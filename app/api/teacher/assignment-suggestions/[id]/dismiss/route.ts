// route-policy: auth=session; scope=tenant; authority=class-teacher-or-school-admin; rationale=dismisses a suggestion for the class teacher or that school's administrator
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isAssignmentLessonLinkageEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

/**
 * POST /api/teacher/assignment-suggestions/[id]/dismiss
 * Part 5: Dismiss a pending assignment suggestion.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  if (!isAssignmentLessonLinkageEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const user = await requireRole("TEACHER", "ADMIN");
    const { id } = params;

    const suggestion = await prisma.assignmentSuggestion.findUnique({
      where: { id },
    });

    if (!suggestion || suggestion.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Suggestion not found" }, { status: 404 });
    }
    // The same people who may create an assignment for this class.
    const cls = await prisma.class.findUnique({ where: { id: suggestion.classId }, select: { schoolId: true, teacherId: true } });
    if (cls?.schoolId !== user.schoolId || (user.role !== "ADMIN" && cls.teacherId !== user.id)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await prisma.assignmentSuggestion.update({
      where: { id },
      data: { status: "dismissed" },
    });

    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Failed to dismiss suggestion" },
      { status: err?.status ?? 500 }
    );
  }
}
