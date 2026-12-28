// app/teacher/homework/page.tsx
import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export const dynamic = "force-dynamic";

type AppSession = {
  user?: {
    id?: string;
    role?: "STUDENT" | "TEACHER" | "ADMIN" | string;
  };
};

type TeacherHomeworkListProps = {
  searchParams?: { [key: string]: string | string[] | undefined };
};

export default async function TeacherHomeworkList({
  searchParams = {},
}: TeacherHomeworkListProps) {
  const rawSession = await getServerSession(authOptions);
  const session = rawSession as AppSession | null;

  if (!session?.user?.id) {
    redirect("/login");
  }

  if (session.user.role !== "TEACHER") {
    redirect("/");
  }

  const teacherId = session.user.id;

  const classIdParam = searchParams.classId;
  const classId =
    typeof classIdParam === "string" ? classIdParam : undefined;

  // Get teacher's classes
  const classes = await prisma.class.findMany({
    where: { teacherId },
    include: {
      School: true,
    },
  });

  if (classes.length === 0) {
    return (
      <div className="home">
        <header className="home-top"><h1>Homework</h1></header>
        <section className="home-panel"><h2>No classes found</h2><p>Contact your admin to assign you to a class before managing homework.</p></section>
      </div>
    );
  }

  // Only the teacher's own classes; anything else in the address shows the first one.
  const selectedClassId = (classes.find((cls) => cls.id === classId) ?? classes[0]).id;

  const homework = await prisma.homework.findMany({
    where: {
      classId: selectedClassId,
    },
    include: {
      Class: true,
      submissions: { select: { teacherScore: true } },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const selectedClass = classes.find((c) => c.id === selectedClassId);
  const selectedClassName = selectedClass?.name || "Selected class";

  const day = (date: Date) => new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>Homework</h1><p>View and manage homework for your classes.</p></div>
        <InteractiveButton primary href="/teacher/homework/new">Create Homework</InteractiveButton>
      </header>

      <nav className="staff-tools" aria-label="Your classes">
        {classes.map((cls) => <Link key={cls.id} href={`/teacher/homework?classId=${cls.id}`} className="pdv2-action" aria-current={cls.id === selectedClassId ? "page" : undefined}>{cls.name}</Link>)}
      </nav>

      <section className="home-panel" aria-labelledby="homework-list">
        <h2 id="homework-list">{selectedClassName}</h2>
        {homework.length === 0 ? <p>No homework yet. Create the first homework for {selectedClassName}.</p>
          : <ul className="staff-list">{homework.map((hw) => {
            const marked = hw.submissions.filter((s) => s.teacherScore !== null).length;
            return <li key={hw.id}><Link href={`/teacher/homework/${hw.id}`} className="home-row">
              <span><b>{hw.title}</b>{hw.instructions && <small className="staff-short">{hw.instructions}</small>}<small>Given {day(hw.createdAt)}{hw.dueAt && ` · Due ${day(hw.dueAt)}`}</small></span>
              <span className="staff-end"><b>{hw.submissions.length} handed in</b><small>{marked} marked</small></span>
            </Link></li>;
          })}</ul>}
      </section>
    </div>
  );
}
