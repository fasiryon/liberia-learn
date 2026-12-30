// app/teacher/class/[id]/students/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";

import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export const dynamic = "force-dynamic";

type AppSession = {
  user?: {
    id?: string;
    role?: "STUDENT" | "TEACHER" | "ADMIN" | string;
    name?: string | null;
    email?: string | null;
  };
};

export default async function ClassStudentsPage({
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
  const classId = params.id;

  const cls = await prisma.class.findFirst({
    where: {
      id: classId,
      teacherId,
    },
    include: {
      School: true,
      enrollments: {
        include: {
          Student: {
            include: {
              user: true,
              grades: true, // we'll filter by class in code
            },
          },
        },
      },
      homework: true,
    },
  });

  if (!cls) {
    // Either class not found, or you don't teach it
    redirect("/teacher");
  }

  const students = cls.enrollments.map((enr) => {
    const s = enr.Student;
    const gradesForThisClass = s.grades.filter((g) => g.classId === cls.id);

    const avg =
      gradesForThisClass.length > 0
        ? gradesForThisClass.reduce((sum, g) => sum + g.percent, 0) /
          gradesForThisClass.length
        : null;

    const lastUpdated =
      gradesForThisClass.length > 0
        ? gradesForThisClass
            .slice()
            .sort(
              (a, b) =>
                new Date(b.computedAt).getTime() -
                new Date(a.computedAt).getTime()
            )[0].computedAt
        : null;

    return {
      id: s.id,
      name: s.user?.name || "Unnamed student",
      email: s.user?.email || "",
      place: [s.community, s.county].filter(Boolean).join(", "),
      avgGrade: avg,
      lastUpdated,
    };
  });

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>{cls.name}</h1><p>{subjectLabel(cls.subject)} · {students.length === 1 ? "1 student" : `${students.length} students`} · {cls.homework.length} homework set</p></div>
      </header>
      <section className="home-panel" aria-labelledby="students">
        <h2 id="students">Students</h2>
        {students.length === 0 ? <p>No students enrolled in this class yet.</p>
          : <ul className="staff-list">{students.map((s) => <li key={s.id}>
            <Link className="home-row staff-row" href={`/teacher/student/${s.id}`}>
              <span><b>{s.name}</b><small>{s.place || "Location not recorded"}</small>{s.email && <small>{s.email}</small>}</span>
              <span className="staff-end"><b>{s.avgGrade !== null ? `${s.avgGrade.toFixed(1)}%` : "No marks yet"}</b><small>Homework average{s.lastUpdated && ` · ${new Date(s.lastUpdated).toLocaleDateString("en-LR")}`}</small></span>
            </Link>
          </li>)}</ul>}
      </section>
    </div>
  );
}
