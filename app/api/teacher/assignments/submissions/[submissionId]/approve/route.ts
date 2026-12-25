// route-policy: auth=session; scope=record; authority=assignment-class-teacher-or-school-admin; rationale=a teacher of the assignment's own-school class (or a school admin) turns a suggestion into the official, teacher-verified score
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { RELOAD_TO_MARK, SeenTurnedInAt, WORK_CHANGED, isWorkSeen, seenTime } from "@/lib/gam/seenWork";
import { approvableMark, markOutOf, markProblem } from "@/lib/assignments/marks";
import { sendPushToUser } from "@/lib/push/sendPush";
import { sendGuardianSMS } from "@/lib/guardian/sms-service";

export const dynamic = "force-dynamic";

const ApproveBodySchema = z.object({
  /** A mark the teacher typed. */
  overrideGrade: z.number().int().min(0).optional(),
  /** The converted mark the teacher was shown. What is saved is what they saw. */
  expectedMark: z.number().int().min(0).optional(),
  /** The hand-in time of the work the teacher was shown. The mark is saved only for that work. */
  seenTurnedInAt: SeenTurnedInAt,
});

export async function POST(
  req: NextRequest,
  { params }: { params: { submissionId: string } },
) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) {
      return NextResponse.json({ error: "School context required" }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const parsed = ApproveBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: RELOAD_TO_MARK }, { status: 400 });
    }

    const submission = await prisma.assignmentSubmission.findUnique({
      where: { id: params.submissionId },
      include: {
        Assignment: {
          select: {
            id: true,
            title: true,
            points: true,
            classId: true,
            Class: {
              select: {
                schoolId: true,
                teacherId: true,
                name: true,
              },
            },
          },
        },
        Student: {
          select: {
            id: true,
            user: { select: { id: true, name: true } },
            guardians: { select: { guardianId: true } },
          },
        },
      },
    });

    if (!submission) {
      return NextResponse.json({ error: "Submission not found" }, { status: 404 });
    }
    if (submission.Assignment.Class.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (user.role !== "ADMIN" && submission.Assignment.Class.teacherId !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const { seenTurnedInAt } = parsed.data;
    if (!isWorkSeen(submission.turnedInAt, seenTurnedInAt)) return NextResponse.json(WORK_CHANGED, { status: 409 });
    if (submission.aiGrade === null) {
      return NextResponse.json({ error: "No AI grade to approve" }, { status: 400 });
    }

    const { points } = submission.Assignment;
    const { overrideGrade, expectedMark } = parsed.data;
    if (overrideGrade === undefined) {
      const offered = approvableMark(submission, points);
      if (offered === null) return NextResponse.json({ error: "There is no suggestion to approve. Type a mark." }, { status: 400 });
      if (expectedMark === undefined) return NextResponse.json({ error: "Reload the page, check the mark and approve it again." }, { status: 400 });
      if (expectedMark !== offered) return NextResponse.json({ error: "The suggested mark has changed. Reload the page and check it." }, { status: 409 });
    }
    const finalGrade = overrideGrade ?? expectedMark!;
    const problem = markProblem(finalGrade, points);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const now = new Date();

    // Only while the work still waits with the same suggestion, so a mark given meanwhile is never replaced.
    const changed = await prisma.assignmentSubmission.updateMany({
      where: { id: params.submissionId, teacherApproved: false, aiGrade: submission.aiGrade, turnedInAt: seenTime(seenTurnedInAt) },
      data: {
        score: finalGrade,
        feedback: submission.aiFeedback ?? undefined,
        gradedAt: now,
        gradedBy: user.id,
        teacherApproved: true,
        approvedAt: now,
      },
    });
    if (changed.count !== 1) {
      return NextResponse.json({ error: "This work has been marked, or the work or its suggestion has changed. Reload the page and check it." }, { status: 409 });
    }

    logAudit({
      userId: user.id,
      schoolId: user.schoolId,
      action: "homework.ai_grade_approved",
      resourceType: "assignment_submission",
      resourceId: submission.id,
      details: {
        assignmentId: submission.Assignment.id,
        aiGrade: submission.aiGrade,
        finalGrade,
        overridden: overrideGrade !== undefined,
      },
    });

    const studentUserId = submission.Student.user.id;

    sendPushToUser(studentUserId, {
      title: "Assignment Graded",
      body: `Your ${submission.Assignment.title} has been graded. Score: ${markOutOf(finalGrade, points)}`,
      url: `/student/assignments/${submission.assignmentId}`,
    }).catch(() => null);

    const guardianIds = submission.Student.guardians
      .map((g) => g.guardianId)
      .filter((id): id is string => Boolean(id));

    for (const guardianId of guardianIds) {
      sendGuardianSMS({
        schoolId: user.schoolId,
        studentId: submission.Student.id,
        guardianId,
        messageType: "custom",
        payload: {
          message: `${submission.Student.user.name ?? "Your student"} received ${markOutOf(finalGrade, points)} on ${submission.Assignment.title}. Log in to LiberiaLearn to see feedback.`,
          studentName: submission.Student.user.name ?? "Student",
          assignmentTitle: submission.Assignment.title,
          schoolName: "",
        },
        actorUserId: user.id,
        idempotencyKey: `assignment-graded:${submission.id}:${guardianId}`,
      }).catch(() => null);
    }

    return NextResponse.json({
      ok: true,
      submission: {
        id: submission.id,
        grade: finalGrade,
        teacherApproved: true,
        approvedAt: now.toISOString(),
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to approve grade";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
