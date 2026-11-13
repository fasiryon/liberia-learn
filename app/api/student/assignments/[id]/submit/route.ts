import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";

import { requireRole } from "@/lib/auth";
import { logAuditRequired } from "@/lib/audit";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { notifyAssignmentSubmitted } from "@/lib/assignment-notifications";
import { prisma } from "@/lib/db";
import { getAssignmentTargetStudentIds } from "@/lib/assignments/targeting";
import { recordSloEvent } from "@/lib/slo/tracker";
import { logProductSignal } from "@/lib/autonomous/signals/productSignalService";
import { gradeHomework } from "@/lib/ai/homeworkGrader";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const startedAt = Date.now();
  try {
    const user = await requireRole("STUDENT");
    const body = await req.json().catch(() => null);
    const content = typeof body?.content === "string" ? body.content.trim() : "";

    if (!content) {
      return NextResponse.json({ error: "Assignment content is required." }, { status: 400 });
    }

    const student = await prisma.student.findUnique({
      where: { userId: user.id },
      select: {
        id: true,
        user: { select: { name: true, schoolId: true } },
        enrollments: { select: { classId: true } },
      },
    });
    if (!student) {
      return NextResponse.json({ error: "Student record not found." }, { status: 404 });
    }

    const assignment = await prisma.assignment.findUnique({
      where: { id: params.id },
      include: {
        Class: {
          select: {
            id: true,
            schoolId: true,
            School: { select: { name: true } },
          },
        },
      },
    });
    if (!assignment) {
      return NextResponse.json({ error: "Assignment not found." }, { status: 404 });
    }

    const isEnrolled = student.enrollments.some((enrollment) => enrollment.classId === assignment.classId);
    if (!isEnrolled || assignment.Class.schoolId !== user.schoolId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const targetStudentIds = await getAssignmentTargetStudentIds(assignment.id);
    if (targetStudentIds.length > 0 && !targetStudentIds.includes(student.id)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const pendingState = { score: null, gradedAt: null, gradedBy: null, teacherApproved: false, approvedAt: null };
    const submission = await prisma.$transaction(async (tx) => {
      const key = { assignmentId: assignment.id, studentId: student.id };
      const turnedInAt = new Date();
      await tx.assignmentSubmission.createMany({ data: [{ ...key, turnedInAt, content }], skipDuplicates: true });
      const changed = await tx.assignmentSubmission.updateMany({
        where: {
          ...key, ...pendingState,
          Student: { userId: user.id, user: { schoolId: user.schoolId } },
          Assignment: { Class: { schoolId: user.schoolId, enrollments: { some: { studentId: student.id } } } },
        },
        data: { turnedInAt, content, aiGrade: null, aiFeedback: null, aiRationale: null, aiGradedAt: null, autoReleasedAt: null },
      });
      if (changed.count !== 1) throw Object.assign(new Error("Submission is graded, approved, or no longer available for revision."), { status: 409 });
      const current = await tx.assignmentSubmission.findUniqueOrThrow({ where: { assignmentId_studentId: key } });
      await logAuditRequired({
        userId: user.id, schoolId: user.schoolId,
        action: "assignment.submitted", resourceType: "assignment_submission", resourceId: current.id,
        details: { assignmentId: assignment.id, contentHash: createHash("sha256").update(content).digest("hex"), turnedInAt: current.turnedInAt?.toISOString() ?? null },
      }, tx);
      return current;
    });

    await logProductSignal({
      schoolId: assignment.Class.schoolId,
      classId: assignment.classId,
      userId: user.id,
      studentId: student.id,
      actor: { type: "student", id: user.id, role: "STUDENT" },
      target: { type: "assignment_submission", id: submission.id },
      eventType: "assignment.submitted",
      source: "/api/student/assignments/[id]/submit",
      contentId: assignment.contentId ?? null,
      dedupeKey: `assignment.submitted:${assignment.Class.schoolId}:${submission.id}`,
      metadata: {
        assignmentId: assignment.id,
        submittedAt: submission.turnedInAt?.toISOString() ?? null,
        contentLength: content.length,
      },
    });

    await notifyAssignmentSubmitted({
      actorUserId: user.id,
      schoolId: assignment.Class.schoolId,
      schoolName: assignment.Class.School?.name ?? "School",
      studentId: student.id,
      studentName: student.user.name?.trim() || "Student",
      assignmentTitle: assignment.title,
    }).catch(() => null);

    // Fire-and-forget AI grading — does not block submission response
    void (async () => {
      try {
        const gradeResult = await gradeHomework(
          { content },
          { title: assignment.title, description: assignment.description ?? null },
        );
        await prisma.assignmentSubmission.updateMany({
          // A delayed proposal belongs only to this still-pending revision.
          where: { id: submission.id, content, turnedInAt: submission.turnedInAt, ...pendingState },
          data: {
            aiGrade: gradeResult.grade,
            aiFeedback: gradeResult.feedback,
            aiRationale: gradeResult.rationale,
            aiGradedAt: new Date(),
          },
        });
      } catch {
        // Silent — AI grading is best-effort
      }
    })();

    recordSloEvent({
      service: "submit",
      success: true,
      latencyMs: Date.now() - startedAt,
      schoolId: user.schoolId ?? null,
    });

    return NextResponse.json({ ok: true, submissionId: submission.id, submittedAt: submission.turnedInAt });
  } catch (err) {
    recordSloEvent({
      service: "submit",
      success: false,
      latencyMs: Date.now() - startedAt,
      schoolId: null,
    });
    return handleApiError(err);
  }
}
