// route-policy: auth=session; scope=record; authority=student-class-membership; rationale=Completes a teacher lesson for the signed-in student only; class and publication are checked before any write.
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { completeTeacherLesson } from "@/lib/student/completeTeacherLesson";
import { LESSON_ANSWERS_MISSING } from "@/lib/student/exitTicket";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  { params }: { params: { contentId: string } }
) {
  try {
    const user = await requireRole("STUDENT");
    const body = await req.json().catch(() => null);
    const result = await completeTeacherLesson(user, params.contentId, Array.isArray(body?.exitTicketAnswers) ? body.exitTicketAnswers : []);
    return NextResponse.json({
      success: true,
      completedAt: result.completedAt,
      exitTicketScore: result.exitTicketScore,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Failed to complete lesson", ...(err?.code === LESSON_ANSWERS_MISSING ? { code: err.code } : {}) },
      { status: err?.status ?? 500 }
    );
  }
}
