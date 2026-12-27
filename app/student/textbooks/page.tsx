import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { listAuthorizedLearnerContent } from "@/lib/student/learnDiscovery.server";
import { buildCurriculumDisplayTitle } from "@/lib/curriculum/title";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export const dynamic = "force-dynamic";

export default async function StudentTextbooksPage() {
  const user = await requireRole("STUDENT");
  const student = await prisma.student.findUnique({ where: { userId: user.id }, select: { currentGrade: true, deletedAt: true, user: { select: { schoolId: true } } } });
  const validStudent = student && !student.deletedAt && user.schoolId && student.user.schoolId === user.schoolId;
  const lessons = validStudent && student.currentGrade ? await listAuthorizedLearnerContent(user, { grade: student.currentGrade, contentType: { in: ["lesson", "unit_plan", "term_plan", "full_pack"] } }, 36) : [];
  const subjects = [...new Set(lessons.map(row => row.subject))];
  const empty = !validStudent ? ["Library unavailable", "Ask your teacher to check your school access."]
    : !student.currentGrade ? ["Your placement comes first", "Ask your teacher to complete your grade placement so your readings can appear here."]
    : ["Your reading shelf is waiting", "No readings are available for your grade yet. Your teacher can help you find a lesson to read."];
  return <main id="main-content" className="home" aria-labelledby="textbooks-heading">
    <header className="home-top"><div><h1 id="textbooks-heading">My Textbooks</h1><p>Curriculum readings for your grade. These are authorized curriculum readings, not published textbook editions.</p></div>
      {process.env.NODE_ENV !== "production" && <InteractiveButton href="/pilot-preview/textbooks">Explore the synthetic book demo</InteractiveButton>}</header>
    {!lessons.length ? <section className="home-panel"><h2>{empty[0]}</h2><p>{empty[1]}</p></section>
      : <div className="pages-stack">{subjects.map(subject => <section key={subject} aria-label={subjectLabel(String(subject))}><h2>{subjectLabel(String(subject))}</h2>
        <ul className="pages-list mt-3">{lessons.filter(row => row.subject === subject).map(row => <li key={row.contentId}><Link className="pages-row" href={row.contentType === "lesson" ? `/student/textbooks/${encodeURIComponent(row.contentId)}` : `/student/lesson/${encodeURIComponent(row.contentId)}`}>
          <SubjectPicture subject={String(subject)} /><div><b>{buildCurriculumDisplayTitle({ title: row.title, payload: row.payload, subject: row.subject, gradeLevel: row.grade })}</b><small>Grade {row.grade}, {row.contentType.replace(/_/g, " ")}</small></div>
          <p className="pages-marked">{row.contentType === "lesson" ? "Open reading" : "Open resource"}</p></Link></li>)}</ul></section>)}</div>}
  </main>;
}
