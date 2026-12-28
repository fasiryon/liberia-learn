import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import Link from "next/link";
import { redirect } from "next/navigation";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export default async function TeacherDiscussionListPage() {
  const user = await requireRole("TEACHER").catch(() => null);
  if (!user) redirect("/login");

  const classes = await prisma.class.findMany({
    where: { schoolId: user.schoolId! },
    select: {
      id: true,
      name: true,
      subject: true,
      _count: { select: { discussionThreads: true } },
      discussionThreads: {
        select: {
          posts: {
            where: { pending: true },
            select: { id: true },
          },
        },
      },
    },
  });

  const classData = classes.map((cls) => ({
    id: cls.id,
    name: cls.name,
    subject: cls.subject,
    threadCount: cls._count.discussionThreads,
    pendingCount: cls.discussionThreads.reduce((sum, t) => sum + t.posts.length, 0),
  }));

  return (
    <div className="home">
      <header className="home-top"><div><h1>Class discussions</h1><p>Open a class to read, answer and check what students wrote.</p></div></header>
      <section className="home-panel" aria-label="Classes">
        {classData.length === 0 ? <p>No classes yet.</p>
          : <ul className="staff-list w-full">{classData.map((cls) => <li key={cls.id}><Link href={`/teacher/class/${cls.id}/discussion`} className="home-row">
            <span><b>{cls.name}</b><small>{subjectLabel(cls.subject)} · {cls.threadCount === 1 ? "1 discussion" : `${cls.threadCount} discussions`}</small></span>
            {cls.pendingCount > 0 && <span className="staff-tag">{cls.pendingCount} to check</span>}
          </Link></li>)}</ul>}
      </section>
    </div>
  );
}
