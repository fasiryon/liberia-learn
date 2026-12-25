// route-policy: auth=session; scope=record; authority=assignment-class-teacher-or-school-admin; rationale=a teacher of the assignment's own-school class (or a school admin) records the official, teacher-verified score
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { SeenTurnedInAt, WORK_CHANGED, isWorkSeen, seenTime } from "@/lib/gam/seenWork";
import { markOutOf, markPercent, markProblem } from "@/lib/assignments/marks";
import { notifyAssignmentGraded } from "@/lib/assignment-notifications";
import { sendPushToUser } from "@/lib/push/sendPush";
import { logProductSignal } from "@/lib/autonomous/signals/productSignalService";

export const dynamic = "force-dynamic";

const GradeBodySchema = z.object({
  grade: z.number().int().min(0),
  feedback: z.string().trim().max(2000).default(""),
  rubricScore: z.record(z.string(), z.number()).optional(),
  /** The mark the page showed as stored. When it is sent, a mark changed meanwhile is not replaced. */
  expectedScore: z.number().nullable().optional(),
  /** The hand-in time of the work the page showed. The mark is saved only for that work. */
  seenTurnedInAt: SeenTurnedInAt,
});

export async function POST(
  req: NextRequest,
  { params }: { params: { submissionId: string } }
) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) {
      return NextResponse.json({ error: "School context required" }, { status: 400 });
    }

    const body = await req.json();
    const parsed = GradeBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join("; ") },
        { status: 400 }
      );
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
            contentId: true,
            Class: {
              select: {
                schoolId: true,
                teacherId: true,
                subject: true,
                School: { select: { name: true } },
              },
            },
          },
        },
        Student: {
          select: {
            id: true,
            user: { select: { id: true, name: true, email: true } },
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

    const { expectedScore, seenTurnedInAt } = parsed.data;
    if (!isWorkSeen(submission.turnedInAt, seenTurnedInAt)) return NextResponse.json(WORK_CHANGED, { status: 409 });
    const changed = () => NextResponse.json({ error: "MARK_CHANGED", code: "MARK_CHANGED" }, { status: 409 });
    if (expectedScore !== undefined && submission.score !== expectedScore) return changed();

    const { points } = submission.Assignment;
    const problem = markProblem(parsed.data.grade, points);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const percent = markPercent(parsed.data.grade, points) ?? 0;

    const updated = await prisma.assignmentSubmission.update({
      where: { id: params.submissionId, turnedInAt: seenTime(seenTurnedInAt), ...(expectedScore === undefined ? {} : { score: expectedScore }) },
      data: {
        score: parsed.data.grade,
        feedback: parsed.data.feedback,
        gradedAt: new Date(),
        gradedBy: user.id,
        // The teacher entered this score, so it is teacher-verified (LL-AEP-001) and leaves the AI review queue.
        teacherApproved: true,
        rubricScore: parsed.data.rubricScore ? JSON.parse(JSON.stringify(parsed.data.rubricScore)) : null,
      },
    }).catch((err: { code?: string }) => { if (err?.code === "P2025") return null; throw err; });
    if (!updated) {
      const current = await prisma.assignmentSubmission.findUnique({ where: { id: params.submissionId }, select: { turnedInAt: true } });
      return isWorkSeen(current?.turnedInAt, seenTurnedInAt) ? changed() : NextResponse.json(WORK_CHANGED, { status: 409 });
    }

    logAudit({
      userId: user.id,
      schoolId: user.schoolId,
      action: "gradebook.entry.created",
      resourceType: "assignment_submission",
      resourceId: updated.id,
      details: { assignmentId: submission.Assignment.id, grade: parsed.data.grade, ...(submission.aiGrade === null || submission.aiGrade === undefined ? {} : { suggestedPercent: submission.aiGrade }) },
    });

    await logProductSignal({
      schoolId: user.schoolId,
      classId: submission.Assignment.classId,
      userId: user.id,
      studentId: submission.Student.id,
      actor: { type: "user", id: user.id, role: user.role },
      target: { type: "assignment_submission", id: updated.id },
      eventType: "assignment.graded",
      source: "/api/teacher/assignments/submissions/[submissionId]/grade",
      contentId: submission.Assignment.contentId ?? null,
      subject: String(submission.Assignment.Class.subject),
      dedupeKey: `assignment.graded:${user.schoolId}:${updated.id}:${updated.gradedAt?.toISOString() ?? "now"}`,
      metadata: {
        assignmentId: submission.Assignment.id,
        scoreBand: percent >= 80 ? "high" : percent >= 60 ? "passing" : "needs_support",
        hasRubricScore: Boolean(parsed.data.rubricScore),
      },
    });

    if (parsed.data.feedback.trim()) {
      await logProductSignal({
        schoolId: user.schoolId,
        classId: submission.Assignment.classId,
        userId: user.id,
        studentId: submission.Student.id,
        actor: { type: "user", id: user.id, role: user.role },
        target: { type: "assignment_submission", id: updated.id },
        eventType: "teacher.feedback.created",
        source: "/api/teacher/assignments/submissions/[submissionId]/grade",
        contentId: submission.Assignment.contentId ?? null,
        subject: String(submission.Assignment.Class.subject),
        dedupeKey: `teacher.feedback.assignment:${user.schoolId}:${updated.id}:${updated.gradedAt?.toISOString() ?? "now"}`,
        metadata: {
          assignmentId: submission.Assignment.id,
          feedbackLength: parsed.data.feedback.length,
          feedbackChannel: "assignment_grade",
        },
      });
    }

    notifyAssignmentGraded({
      actorUserId: user.id,
      schoolId: user.schoolId,
      schoolName: submission.Assignment.Class.School?.name ?? "School",
      studentId: submission.Student.id,
      studentName: submission.Student.user.name?.trim() || "Student",
      assignmentTitle: submission.Assignment.title,
      score: parsed.data.grade,
      points,
    }).catch(() => null);

    const studentUserId = submission.Student.user.id;
    if (studentUserId) {
      sendPushToUser(studentUserId, {
        title: "Assignment graded",
        body: `${submission.Assignment.title}: ${markOutOf(parsed.data.grade, points)}`,
        url: "/assignments",
      }).catch(() => null);
    }

    return NextResponse.json({
      ok: true,
      submission: {
        id: updated.id,
        grade: updated.score,
        feedback: updated.feedback,
        gradedAt: updated.gradedAt?.toISOString() ?? null,
        gradedBy: updated.gradedBy,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Failed to grade submission";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
