import { getServerSession } from "next-auth";
import { redirect, notFound } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { getStudentWaecReadiness } from "@/lib/waec/readiness";
import { waecSubjectFromSlug, waecSlug } from "@/lib/waec/syllabus";
import { Trend } from "@/components/waec/WaecUi";
import { WAEC_MIN_GRADE } from "@/lib/waec/eligibility";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export const dynamic = "force-dynamic";

const topicStatus = (score: number | null) => (score == null ? "Not started" : score >= 85 ? "Mastered" : score >= 50 ? "On track" : "Needs work");

export default async function WaecSubjectDetailPage({ params }: { params: { subject: string } }) {
  const subject = waecSubjectFromSlug(params.subject);
  if (!subject) notFound();

  const session = (await getServerSession(authOptions)) as { user?: { id?: string; role?: string } } | null;
  if (!session?.user?.id) redirect("/login");
  if (session.user.role === "TEACHER") redirect("/teacher");
  if (session.user.role === "ADMIN") redirect("/admin");

  const student = await prisma.student.findFirst({
    where: { userId: session.user.id },
    select: {
      id: true, currentGrade: true,
    },
  });
  if (!student || (student.currentGrade ?? 0) < WAEC_MIN_GRADE) redirect("/dashboard");

  const r = await getStudentWaecReadiness(student.id, subject.id);

  // Marked written exercises from lessons. The table has no subject, so the page says "across all subjects".
  let writtenCount = 0;
  try {
    writtenCount = await prisma.gradedSubmission.count({ where: { studentId: student.id, status: "graded" } });
  } catch { /* model optional */ }

  const slug = waecSlug(subject.id);

  return (
    <ErrorBoundary>
      <main className="home" aria-labelledby="waec-heading">
        <header className="home-top"><div><h1 id="waec-heading">{subject.name}</h1><p>WAEC Prep</p></div><InteractiveButton href="/student/waec">All WAEC subjects</InteractiveButton></header>
        <div className="pages-stack">
          <section className="home-panel" aria-labelledby="waec-ready">
            <h2 id="waec-ready">{r.readiness == null ? "Not yet assessed" : `${r.readiness}% ready`}</h2>
            <p><Trend trend={r.trend} /> Syllabus covered: {Math.round(r.coverage * 100)}%</p>
            {r.nextFocusName && <p>Next focus: <b>{r.nextFocusName}</b></p>}
            <InteractiveButton primary href={`/student/waec/${slug}/practice`}>{r.readiness == null ? "Take a placement assessment" : "Start practice"}</InteractiveButton>
          </section>
          <section className="home-panel" aria-labelledby="waec-topics">
            <h2 id="waec-topics">WAEC syllabus coverage</h2>
            <dl className="pages-facts">{r.topics.map((t) => <div key={t.topicId}><dt>{t.name}</dt><dd>{topicStatus(t.score)}{t.score == null ? "" : `, ${Math.round(t.score)}%`}</dd></div>)}</dl>
          </section>
          <section className="home-panel" aria-labelledby="waec-written">
            <h2 id="waec-written">Written exercises</h2>
            <p>{writtenCount === 0 ? "None marked yet." : `${writtenCount} marked in your lessons, across all subjects.`}</p>
          </section>
        </div>
      </main>
    </ErrorBoundary>
  );
}
