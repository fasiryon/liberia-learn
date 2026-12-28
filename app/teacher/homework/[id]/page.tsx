// app/teacher/homework/[id]/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { GradeSubmissionForm } from "@/components/GradeSubmissionForm";
import { AiReviewButton } from "@/components/AiReviewButton";
import { loadOfficialRevisions } from "@/lib/gam/officialRevision";
import { LabRuns } from "@/components/teacher/LabRuns";
import { loadLabRuns } from "@/lib/teacher/labRuns";
import { homeworkWork } from "@/lib/gam/seenWork";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";
import { answerTexts, questionTexts } from "@/lib/homework/questions";

export const dynamic = "force-dynamic";

type AppSession = {
  user?: {
    id?: string;
    role?: "STUDENT" | "TEACHER" | "ADMIN" | string;
    name?: string | null;
  };
};

export default async function TeacherHomeworkDetail({
  params,
}: {
  params: { id: string };
}) {
  const rawSession = await getServerSession(authOptions);
  const session = rawSession as AppSession | null;

  if (!session?.user?.id) redirect("/login");
  if (session.user.role !== "TEACHER" && session.user.role !== "ADMIN") {
    redirect("/");
  }

  const teacherId = session.user.id as string;
  const homeworkId = params.id;

  const homework = await prisma.homework.findFirst({
    where: {
      id: homeworkId,
      Class: { teacherId },
    },
    include: {
      Class: {
        include: {
          School: true,
          enrollments: {
            include: {
              Student: {
                include: {
                  user: true,
                },
              },
            },
          },
        },
      },
      submissions: {
        include: {
          Student: {
            include: {
              user: true,
            },
          },
        },
        orderBy: { submittedAt: "desc" },
      },
    },
  });

  if (!homework) {
    return (
      <div className="home">
        <header className="home-top"><h1>Homework not found</h1></header>
        <section className="home-panel"><p>This assignment doesn&apos;t exist or doesn&apos;t belong to your classes.</p><Link href="/teacher/homework" className="pdv2-action">Back to homework list</Link></section>
      </div>
    );
  }

  const totalStudents = homework.Class.enrollments.length;
  const submissions = homework.submissions;
  // Each form states the official revision it was rendered with; the grade route refuses a stale one (409).
  const revisions = await loadOfficialRevisions(prisma as any, homework.Class.schoolId, submissions.map((s) => s.id));
  const labRuns = await loadLabRuns(prisma, homework.Class.schoolId, submissions.map((s) => ({ submissionId: s.id, classId: homework.classId, scheduledWorkId: homework.scheduledWorkId, pupilUserId: s.Student.userId })));
  const submittedCount = submissions.length;
  const gradedCount = submissions.filter((s) => s.teacherScore !== null).length;

  const averageScore =
    gradedCount > 0
      ? Math.round(
          submissions.reduce((sum, s) => {
            if (s.teacherScore == null) return sum;
            return sum + s.teacherScore;
          }, 0) / gradedCount
        )
      : null;

  const questions = questionTexts(homework.questions);

  const when = (date: Date) => new Date(date).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>{homework.title}</h1><p>{homework.Class.name} · {homework.Class.School?.name || "Your school"}{homework.dueAt && ` · Due ${when(homework.dueAt)}`}</p></div>
        <div className="staff-buttons">
          <Link className="pdv2-action" href={`/teacher/homework?classId=${homework.classId}`}>Back to homework list</Link>
          <Link className="pdv2-action" href={`/teacher/class/${encodeURIComponent(homework.classId)}/review`}>Review this class&apos;s work</Link>
        </div>
      </header>

      <dl className="staff-counts">
        <div><dt>Students</dt><dd>{totalStudents}</dd></div>
        <div><dt>Handed in</dt><dd>{submittedCount}</dd></div>
        <div><dt>Marked</dt><dd>{gradedCount}</dd></div>
        <div><dt>Average mark</dt><dd>{averageScore !== null ? `${averageScore}%` : "No marks yet"}</dd></div>
      </dl>

      <div className="staff-stack">
        <section className="home-panel" aria-labelledby="the-work">
          <h2 id="the-work">Instructions and questions</h2>
          <p className="staff-words">{homework.instructions || "No specific instructions."}</p>
          {questions.length === 0 ? <p>No questions stored for this homework.</p> : <ol className="staff-questions">{questions.map((question, i) => <li key={i}>{question}</li>)}</ol>}
        </section>

        <h2>Submissions ({submittedCount}/{totalStudents})</h2>
        {totalStudents === 0 && <section className="home-panel"><p>No students are enrolled in this class yet.</p></section>}
        {homework.Class.enrollments.map(({ Student: s }) => {
          const submission = submissions.find((sub) => sub.studentId === s.id), name = s.user?.name || "Unnamed student";
          return <section key={s.id} className="home-panel" aria-label={name}>
            <div><h3>{name}</h3><small>{submission ? `Handed in ${when(submission.submittedAt)}` : "Not submitted yet"}</small></div>
            {submission && <>
              <dl className="staff-answers">{answerTexts(submission.answers, questions.length).map((answer, i) => <div key={i}><dt>{i + 1}. {questions[i]}</dt><dd>{answer || "No answer"}</dd></div>)}</dl>
              <LabRuns runs={labRuns.get(submission.id)} className="staff-box" />
              <GradeSubmissionForm
                submissionId={submission.id}
                initialScore={submission.teacherScore}
                initialNotes={submission.teacherNotes || null}
                initialRevision={revisions.get(submission.id) ?? null}
                seenWork={homeworkWork(submission)}
              />
              <AiReviewButton submissionId={submission.id} seenWork={homeworkWork(submission)} alreadyReviewed={submission.aiReviewed} />
            </>}
          </section>;
        })}
      </div>
    </div>
  );
}
