// route-policy: auth=session; scope=record; authority=assignment-class-teacher-or-school-admin; rationale=a teacher of the assignment's own-school class (or a school admin) records the official, teacher-verified score
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { RELOAD_TO_MARK, SeenTurnedInAt, WORK_CHANGED, isWorkSeen, seenTime } from "@/lib/gam/seenWork";
import { markOutOf, markProblem } from "@/lib/assignments/marks";
import { notifyAssignmentGraded } from "@/lib/assignment-notifications";
import { createInboxNotification } from "@/lib/notifications/inboxService";

export const dynamic = "force-dynamic";

const GradeSchema = z.object({
  grade: z.number().int().min(0),
  feedback: z.string().trim().min(3).max(2000),
  aiGradingAssistAction: z.enum(["accepted", "edited"]).optional(),
  /** The hand-in time of the work the page showed. The mark is saved only for that work. */
  seenTurnedInAt: SeenTurnedInAt,
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) {
      return NextResponse.json({ error: "School context required" }, { status: 400 });
    }

    const body = await req.json();
    if (!SeenTurnedInAt.safeParse(body?.seenTurnedInAt).success) return NextResponse.json({ error: RELOAD_TO_MARK }, { status: 400 });
    const parsed = GradeSchema.parse(body);
    const submission = await prisma.assignmentSubmission.findUnique({
      where: { id: params.id },
      include: {
        Assignment: {
          select: {
            id: true,
            title: true,
            points: true,
            Class: {
              select: {
                schoolId: true,
                teacherId: true,
                School: { select: { name: true } },
              },
            },
          },
        },
        Student: {
          select: {
            id: true,
            user: {
              select: {
                id: true,
                name: true,
                email: true,
              },
            },
          },
        },
      },
    });

    if (!submission) {
      return NextResponse.json({ error: "Assignment submission not found" }, { status: 404 });
    }

    if (submission.Assignment.Class.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (user.role !== "ADMIN" && submission.Assignment.Class.teacherId !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!isWorkSeen(submission.turnedInAt, parsed.seenTurnedInAt)) return NextResponse.json(WORK_CHANGED, { status: 409 });

    const { points } = submission.Assignment;
    const problem = markProblem(parsed.grade, points);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });

    const updated = await prisma.assignmentSubmission.update({
      where: { id: params.id, turnedInAt: seenTime(parsed.seenTurnedInAt) },
      data: {
        score: parsed.grade,
        feedback: parsed.feedback,
        gradedAt: new Date(),
        gradedBy: user.id,
        // The teacher entered this score, so it is teacher-verified (LL-AEP-001) and leaves the AI review queue.
        teacherApproved: true,
      },
    }).catch((err: { code?: string }) => { if (err?.code === "P2025") return null; throw err; });
    if (!updated) return NextResponse.json(WORK_CHANGED, { status: 409 });

    await logAudit({
      userId: user.id,
      schoolId: user.schoolId,
      action: "assignment.graded",
      resourceType: "assignment_submission",
      resourceId: updated.id,
      details: {
        assignmentId: submission.Assignment.id,
        grade: parsed.grade,
      },
    });

    if (parsed.aiGradingAssistAction) {
      await logAudit({
        userId: user.id,
        schoolId: user.schoolId,
        action:
          parsed.aiGradingAssistAction === "accepted"
            ? "ai_grading_assist_accepted"
            : "ai_grading_assist_edited",
        resourceType: "assignment_submission",
        resourceId: updated.id,
        details: {
          assignmentId: submission.Assignment.id,
          grade: parsed.grade,
        },
      });
    }

    try {
      await notifyAssignmentGraded({
        actorUserId: user.id,
        schoolId: user.schoolId,
        schoolName: submission.Assignment.Class.School?.name ?? "School",
        studentId: submission.Student.id,
        studentName: submission.Student.user.name?.trim() || "Student",
        assignmentTitle: submission.Assignment.title,
        score: parsed.grade,
        points,
      });
    } catch (notificationError) {
      console.error("Assignment grade notification failed", notificationError);
    }

    // Inbox notification — fire-and-forget
    void (async () => {
      await createInboxNotification(submission.Student.user.id, {
        title: "Assignment Graded",
        body: `Your submission for "${submission.Assignment.title}" received ${markOutOf(parsed.grade, points)}`,
        url: "/assignments",
        type: "grade",
      });
    })().catch(() => null);

    return NextResponse.json({
      ok: true,
      submission: {
        id: updated.id,
        score: updated.score,
        feedback: updated.feedback,
        gradedAt: updated.gradedAt?.toISOString() ?? null,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Failed to grade assignment" }, { status: err?.status ?? 500 });
  }
}
