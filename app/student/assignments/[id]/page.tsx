import { redirect } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";

import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { demoGradeAllowsClass } from "@/lib/demo/gradeRule";
import { logLearningEvent } from "@/lib/events/logLearningEvent";
import { getAssignmentTargetStudentIds } from "@/lib/assignments/targeting";

import AssignmentSubmissionClient from "./AssignmentSubmissionClient";

export default async function StudentAssignmentPage({ params }: { params: { id: string } }) {
  const user = await requireRole("STUDENT");
  const student = await prisma.student.findUnique({
    where: { userId: user.id },
    select: {
      id: true,
      currentGrade: true,
      enrollments: { select: { classId: true } },
    },
  });
  if (!student) {
    redirect("/dashboard");
  }

  const assignment = await prisma.assignment.findUnique({
    where: { id: params.id },
    include: {
      Class: {
        select: {
          id: true,
          schoolId: true,
          gradeLevel: true,
          name: true,
        },
      },
      submissions: {
        where: { studentId: student.id },
        take: 1,
        select: {
          id: true,
          content: true,
          score: true,
          feedback: true,
          gradedAt: true,
          turnedInAt: true,
          teacherApproved: true,
          autoReleasedAt: true,
          aiFeedback: true,
        },
      },
    },
  });
  if (!assignment || !demoGradeAllowsClass(assignment.Class.schoolId, student.currentGrade, assignment.Class.gradeLevel)) {
    redirect("/assignments");
  }

  const isEnrolled = student.enrollments.some((enrollment) => enrollment.classId === assignment.classId);
  if (!isEnrolled || assignment.Class.schoolId !== user.schoolId) {
    redirect("/assignments");
  }
  const targetStudentIds = await getAssignmentTargetStudentIds(assignment.id);
  if (targetStudentIds.length > 0 && !targetStudentIds.includes(student.id)) {
    redirect("/assignments");
  }

  const submission = assignment.submissions[0] ?? null;
  // NR-9.6: only fall back to raw aiFeedback once the submission has been
  // released - teacher-approved, or released as PROVISIONAL feedback after
  // the 72h SLA. A provisional release never sets the official score
  // (LL-AEP-001: no automatic official AI grading); the client labels it.
  const isReleased = Boolean(submission?.teacherApproved || submission?.autoReleasedAt);
  const gradeData = submission
    ? {
        score: submission.score,
        points: assignment.points,
        feedback: submission.feedback ?? (isReleased ? submission.aiFeedback : null) ?? null,
        gradedAt: submission.gradedAt?.toISOString() ?? null,
        turnedInAt: submission.turnedInAt?.toISOString() ?? null,
        teacherApproved: submission.teacherApproved,
        autoReleasedAt: submission.autoReleasedAt?.toISOString() ?? null,
      }
    : null;

  logLearningEvent({
    schoolId: user.schoolId,
    classId: assignment.classId,
    userId: user.id,
    studentId: student.id,
    actor: { type: "student", id: user.id, role: "STUDENT" },
    target: { type: "assignment", id: assignment.id },
    eventType: "assignment_viewed",
    source: "/student/assignments/[id]",
    metadata: { title: assignment.title },
  }).catch(() => null);

  return (
    <main className="home" aria-labelledby="assignment-heading">
      <div className="max-w-4xl space-y-5">
        <header className="home-top">
          <div>
            <h1 id="assignment-heading">{assignment.title}</h1>
            <p>{assignment.Class.name}</p>
          </div>
          <InteractiveButton href="/student/assignments">Back to Assignments</InteractiveButton>
        </header>

        <AssignmentSubmissionClient
          assignmentId={assignment.id}
          title={assignment.title}
          instructions={assignment.description}
          existingContent={submission?.content ?? ""}
          gradeData={gradeData}
        />
      </div>
    </main>
  );
}
