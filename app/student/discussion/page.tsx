import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { demoGradeClasses } from "@/lib/demo/gradeRule";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export default async function StudentDiscussionListPage() {
  const user = await requireRole("STUDENT").catch(() => null);
  if (!user) redirect("/login");

  const student = await prisma.student.findUnique({ where: { userId: user.id }, select: { currentGrade: true } });
  const enrollments = await prisma.enrollment.findMany({
    where: { Student: { userId: user.id }, Class: { ...demoGradeClasses(user.schoolId, student?.currentGrade), schoolId: user.schoolId ?? "__no_school__" } },
    include: {
      Class: {
        select: {
          id: true,
          name: true,
          subject: true,
          discussionThreads: {
            select: {
              id: true,
              updatedAt: true,
              posts: {
                select: { createdAt: true },
                orderBy: { createdAt: "desc" },
                take: 1,
              },
            },
          },
        },
      },
    },
  });

  const lastReads = await prisma.discussionLastRead.findMany({
    where: { userId: user.id },
    select: { threadId: true, readAt: true },
  });
  const readMap = new Map(lastReads.map((lr) => [lr.threadId, lr.readAt]));

  const classes = enrollments.map((e) => {
    const cls = e.Class;
    let unread = 0;
    for (const thread of cls.discussionThreads) {
      const lastPost = thread.posts[0];
      if (lastPost) {
        const readAt = readMap.get(thread.id);
        if (!readAt || lastPost.createdAt > readAt) unread++;
      }
    }
    return {
      id: cls.id,
      name: cls.name,
      subject: cls.subject,
      unread,
      threadCount: cls.discussionThreads.length,
    };
  });

  return (
    <main className="home" aria-labelledby="boards-heading">
      <header className="home-top"><h1 id="boards-heading">Discussion Boards</h1></header>
      {classes.length === 0 ? <p className="home-panel">You are not enrolled in any classes.</p>
        : <ul className="pages-list">{classes.map((cls) => <li key={cls.id}><Link className="pages-row" href={`/student/class/${cls.id}/discussion`}>
          <SubjectPicture subject={cls.subject} /><div><b>{cls.name}</b><small>{subjectLabel(cls.subject)}, {cls.threadCount} thread{cls.threadCount !== 1 ? "s" : ""}</small></div>
          <p className="pages-marked">{cls.unread > 0 ? `${cls.unread} new` : ""}</p></Link></li>)}</ul>}
    </main>
  );
}
