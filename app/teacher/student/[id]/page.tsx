// app/teacher/student/[id]/page.tsx
import { redirect } from "next/navigation";

import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { getOptionalUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { homeworkScoreDisplay } from "@/lib/gam/homeworkScoreDisplay";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export const dynamic = "force-dynamic";

type PageProps = {
  params: { id: string };
};

export default async function TeacherStudentProfilePage({ params }: PageProps) {
  const user = await getOptionalUser();

  if (!user) redirect("/login");
  if (user.role !== "TEACHER" || !user.schoolId) redirect("/");

  const teacherId = user.id;
  const teacherSchoolId = user.schoolId;
  const studentId = params.id;

  // Load student + related data
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: {
      user: true,
      enrollments: {
        include: {
          Class: {
            include: {
              School: true,
              Teacher: true,
            },
          },
        },
      },
      grades: {
        include: {
          Class: true,
        },
        orderBy: { computedAt: "desc" },
        take: 10,
      },
      homeworkSubmissions: {
        include: {
          Homework: {
            include: {
              Class: true,
            },
          },
        },
        orderBy: { submittedAt: "desc" },
        take: 10,
      },
      placementTests: {
        orderBy: { createdAt: "desc" },
        take: 3,
      },
    },
  });

  if (!student) {
    redirect("/teacher");
  }

  // Same roster rule as getTeacherScope: the student must be enrolled in a
  // class this teacher teaches at the teacher's own school.
  const teachesStudent = student.enrollments.some(
    (enr: any) => enr.Class?.teacherId === teacherId && enr.Class?.schoolId === teacherSchoolId
  );

  if (!teachesStudent) {
    redirect("/teacher");
  }

  const studentName = student.user?.name ?? "Student";
  const email = student.user?.email ?? "";
  const location = [student.community, student.county].filter(Boolean).join(", ");

  const avgGrade =
    student.grades.length > 0
      ? (
          student.grades.reduce(
            (sum: number, g: any) => sum + g.percent,
            0
          ) / student.grades.length
        ).toFixed(1)
      : null;

  const latestPlacement = student.placementTests[0] ?? null;

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>{studentName}</h1><p>{location || "Location not recorded"}</p>{email && <p>{email}</p>}</div>
        <InteractiveButton href={`/teacher/students/${student.id}`}>Lessons and assignments</InteractiveButton>
      </header>

      <dl className="staff-counts">
        <div><dt>Homework average ({student.grades.length === 1 ? "1 class" : `${student.grades.length} classes`})</dt><dd>{avgGrade ? `${avgGrade}%` : "No marks yet"}</dd></div>
        <div><dt>{latestPlacement ? `Last placement test: ${latestPlacement.levelLabel} · ${Math.round((latestPlacement.rawScore / latestPlacement.totalQuestions) * 100)}%` : "No placement tests yet"}</dt><dd>{student.currentGrade ? `Grade ${student.currentGrade}` : "Not set"}</dd></div>
        <div><dt>Classes</dt><dd>{student.enrollments.length}</dd></div>
      </dl>

      <div className="staff-stack">
        <section className="home-panel" aria-labelledby="homework">
          <h2 id="homework">Homework submissions</h2>
          {student.homeworkSubmissions.length === 0 ? <p>No homework submissions yet.</p>
            : <ul className="staff-list">{student.homeworkSubmissions.map((s: any) => {
              // REC-11: the teacher's score is official; an AI score is shown only as a PROVISIONAL suggestion.
              const scoreDisplay = homeworkScoreDisplay(s, "teacher");
              return <li key={s.id} className="home-row staff-row">
                <span><b>{s.Homework?.title}</b><small>{s.Homework?.Class?.name} · {new Date(s.submittedAt).toLocaleString("en-LR")}</small></span>
                <span className="staff-end">{scoreDisplay.score != null && (scoreDisplay.status === "PROVISIONAL" ? <span>{scoreDisplay.score}%</span> : <b>{scoreDisplay.score}%</b>)}<small>{scoreDisplay.label}</small></span>
              </li>;
            })}</ul>}
        </section>

        <section className="home-panel" aria-labelledby="averages">
          <h2 id="averages">Homework average by class</h2>
          {student.grades.length === 0 ? <p>No marked homework yet.</p>
            : <ul className="staff-list">{student.grades.map((g: any) => <li key={g.id} className="home-row staff-row">
              <span><b>{g.Class?.name}</b><small>Updated {new Date(g.computedAt).toLocaleDateString("en-LR")}</small></span>
              <span className="staff-end"><b>{g.percent}%</b><small>Homework letter: {g.letter}</small></span>
            </li>)}</ul>}
        </section>

        <section className="home-panel" aria-labelledby="classes">
          <h2 id="classes">Enrolled classes</h2>
          <ul className="staff-list">{student.enrollments.map((enr: any) => <li key={enr.id} className="home-row staff-row">
            <span><b>{enr.Class?.name}</b><small>{enr.Class?.subject && `${subjectLabel(enr.Class.subject)} · `}{enr.Class?.School?.name}</small></span>
            <span className="staff-end"><small>Teacher: {enr.Class?.Teacher?.name ?? "Not set"}</small></span>
          </li>)}</ul>
        </section>
      </div>
    </div>
  );
}
