// route-policy: auth=session; scope=record; authority=assignment-class-teacher-or-school-admin; rationale=a teacher of the assignment's own-school class (or a school admin) converts pending AI suggestions into teacher-approved official scores
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { SeenTurnedInAt, isWorkSeen } from "@/lib/gam/seenWork";
import { approvableMark, markOutOf } from "@/lib/assignments/marks";
import { sendPushToUser } from "@/lib/push/sendPush";
import { sendGuardianSMS } from "@/lib/guardian/sms-service";

export const dynamic = "force-dynamic";

const BulkApproveSchema = z.object({
  assignmentId: z.string().min(1),
  /** The converted mark the teacher was shown for each piece of work. Only these are approved. */
  marks: z.record(z.string(), z.number().int().min(0)),
  /** The hand-in time of each piece of work the teacher was shown. */
  seenTurnedInAt: z.record(z.string(), SeenTurnedInAt),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) {
      return NextResponse.json({ error: "School context required" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const parsed = BulkApproveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Reload the page, check the marks and approve them again." }, { status: 400 });
    }

    const assignment = await prisma.assignment.findUnique({
      where: { id: parsed.data.assignmentId },
      select: {
        id: true,
        title: true,
        points: true,
        Class: {
          select: {
            schoolId: true,
            teacherId: true,
          },
        },
      },
    });

    if (!assignment) {
      return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
    }
    if (assignment.Class.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (user.role !== "ADMIN" && assignment.Class.teacherId !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const waiting = await prisma.assignmentSubmission.findMany({
      where: {
        assignmentId: parsed.data.assignmentId,
        aiGrade: { not: null },
        teacherApproved: false,
        // Provisional AI feedback released after 72h still needs a teacher-verified official score.
      },
      include: {
        Student: {
          select: {
            id: true,
            user: { select: { id: true, name: true } },
            guardians: { select: { guardianId: true } },
          },
        },
      },
    });

    // Work with no real suggestion, or that is not the work and the mark that were shown, stays for the teacher to mark.
    const shown = waiting.flatMap((row) => {
      const mark = approvableMark(row, assignment.points);
      const seen = parsed.data.seenTurnedInAt[row.id];
      return mark !== null && parsed.data.marks[row.id] === mark && seen !== undefined && isWorkSeen(row.turnedInAt, seen) ? [{ ...row, mark }] : [];
    });

    const now = new Date();
    // Each only while the same work still waits with the same suggestion, so a mark given meanwhile is never replaced.
    const written = await Promise.all(
      shown.map((s) =>
        prisma.assignmentSubmission.updateMany({
          where: { id: s.id, teacherApproved: false, aiGrade: s.aiGrade, turnedInAt: s.turnedInAt },
          data: {
            score: s.mark,
            feedback: s.aiFeedback ?? undefined,
            teacherApproved: true,
            approvedAt: now,
            gradedAt: now,
            gradedBy: user.id,
          },
        }),
      ),
    );
    const pending = shown.filter((_, index) => written[index].count === 1);
    const result = {
      ok: true, approved: pending.length, approvedIds: pending.map((row) => row.id),
      waiting: waiting.length - shown.length,
      /** Marked by someone, or given another suggestion, while these were being approved. */
      changed: shown.length - pending.length,
    };
    if (pending.length === 0) return NextResponse.json(result);

    logAudit({
      userId: user.id,
      schoolId: user.schoolId,
      action: "homework.ai_grade_bulk_approved",
      resourceType: "assignment",
      resourceId: parsed.data.assignmentId,
      details: { count: pending.length, assignmentTitle: assignment.title },
    });

    for (const sub of pending) {
      const grade = markOutOf(sub.mark, assignment.points);

      sendPushToUser(sub.Student.user.id, {
        title: "Assignment Graded",
        body: `Your ${assignment.title} has been graded. Score: ${grade}`,
        url: `/student/assignments/${sub.assignmentId}`,
      }).catch(() => null);

      const guardianIds = sub.Student.guardians
        .map((g) => g.guardianId)
        .filter((id): id is string => Boolean(id));

      for (const guardianId of guardianIds) {
        sendGuardianSMS({
          schoolId: user.schoolId!,
          studentId: sub.Student.id,
          guardianId,
          messageType: "custom",
          payload: {
            message: `${sub.Student.user.name ?? "Your student"} received ${grade} on ${assignment.title}. Log in to LiberiaLearn to see feedback.`,
            studentName: sub.Student.user.name ?? "Student",
            assignmentTitle: assignment.title,
            schoolName: "",
          },
          actorUserId: user.id,
          idempotencyKey: `assignment-graded:${sub.id}:${guardianId}`,
        }).catch(() => null);
      }
    }

    return NextResponse.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to bulk approve grades";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
