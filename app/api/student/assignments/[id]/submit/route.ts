// route-policy: auth=session; scope=record; authority=student-own-enrollment; rationale=an enrolled student of the assignment's own-school class submits their own work; graded or approved work is never replaced
import { NextRequest, NextResponse } from "next/server";

import { requireRole } from "@/lib/auth";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { notifyAssignmentSubmitted } from "@/lib/assignment-notifications";
import { prisma } from "@/lib/db";
import { demoGradeAllowsClass } from "@/lib/demo/gradeRule";
import { PENDING_SUBMISSION, recordStudentSubmission } from "@/lib/assignments/recordSubmission";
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
        currentGrade: true,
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
            gradeLevel: true,
            School: { select: { name: true } },
          },
        },
      },
    });
    if (!assignment || !demoGradeAllowsClass(assignment.Class.schoolId, student.currentGrade, assignment.Class.gradeLevel)) {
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

    const recorded = await recordStudentSubmission({ user, assignmentId: assignment.id, studentId: student.id, currentGrade: student.currentGrade, content });
    if (!recorded.ok) {
      throw Object.assign(new Error("Submission is graded, approved, or no longer available for revision."), { status: 409 });
    }
    const { submission } = recorded;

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
          assignment.Class.schoolId,
        );
        await prisma.assignmentSubmission.updateMany({
          // A delayed proposal belongs only to this still-pending revision.
          where: { id: submission.id, content, turnedInAt: submission.turnedInAt, ...PENDING_SUBMISSION },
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
