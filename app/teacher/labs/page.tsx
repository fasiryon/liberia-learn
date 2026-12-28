import Link from "next/link";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";
import { isTeacherReviewed } from "@/lib/labs/labReview";

export const dynamic = "force-dynamic";

export default async function TeacherLabsPage() {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) {
      throw new Error("No school context available.");
    }

    const classes = await prisma.class.findMany({
      where: { teacherId: user.id, schoolId: user.schoolId },
      select: { id: true },
    });

    const classIds = classes.map((cls) => cls.id);
    const scheduledWork = classIds.length
      ? await prisma.scheduledWork.findMany({
          where: { classId: { in: classIds } },
          select: { id: true, scheduledDate: true },
        })
      : [];

    const workMap = new Map(scheduledWork.map((item) => [item.id, item]));
    const sessions = scheduledWork.length
      ? await prisma.labSession.findMany({
          where: {
            schoolId: user.schoolId,
            scheduledWorkId: { in: scheduledWork.map((item) => item.id) },
          },
          select: {
            id: true,
            labId: true,
            scheduledWorkId: true,
            startedAt: true,
            completedAt: true,
            score: true,
            teacherFeedback: true,
            student: { select: { name: true, email: true } },
          },
          orderBy: { startedAt: "desc" },
        })
      : [];

    const labs = sessions.length
      ? await prisma.virtualLab.findMany({
          where: { labId: { in: sessions.map((session) => session.labId) } },
          select: { labId: true, title: true },
        })
      : [];

    const labMap = new Map(labs.map((lab) => [lab.labId, lab.title]));
    const day = (session: (typeof sessions)[number]) => (workMap.get(session.scheduledWorkId ?? "")?.scheduledDate ?? session.startedAt).toLocaleDateString("en-LR", { timeZone: "UTC" });

    return (
      <div className="home">
        <header className="home-top"><div><h1>Lab work</h1><p>Read what each pupil did in a lab, then give your mark and your words.</p></div></header>
        <section className="home-panel" aria-label="Lab work from your classes">
          {sessions.length === 0 ? <p>No lab work from your classes yet.</p>
            : <ul className="staff-list">{sessions.map((session) => <li key={session.id}><Link className="home-row staff-row" href={`/teacher/labs/sessions/${session.id}`}>
              <span><b>{session.student.name ?? session.student.email ?? "Student"}</b><small>{labMap.get(session.labId) ?? getInteractiveLabDefinition(session.labId)?.title ?? "Lab"} · {day(session)}</small></span>
              <span className="staff-end"><b>{Boolean(isTeacherReviewed(session)) ? `Mark: ${session.score}` : session.completedAt ? "To mark" : "Not handed in"}</b></span>
            </Link></li>)}</ul>}
        </section>
      </div>
    );
  } catch (error: any) {
    return (
      <div className="home">
        <header className="home-top"><h1>Lab work</h1></header>
        <p className="home-panel home-late" role="alert">{error?.message ?? "The lab work could not load."}</p>
      </div>
    );
  }
}
