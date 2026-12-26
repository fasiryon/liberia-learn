import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { getStudentWaecReadinessAll } from "@/lib/waec/readiness";
import { WaecSubjectCard } from "@/components/waec/WaecUi";
import { WAEC_MIN_GRADE } from "@/lib/waec/eligibility";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export const dynamic = "force-dynamic";

export default async function WaecDashboardPage() {
  const session = (await getServerSession(authOptions)) as { user?: { id?: string; role?: string } } | null;
  if (!session?.user?.id) redirect("/login");
  if (session.user.role === "TEACHER") redirect("/teacher");
  if (session.user.role === "ADMIN") redirect("/admin");

  const student = await prisma.student.findFirst({
    where: { userId: session.user.id },
    select: {
      id: true,
      currentGrade: true,
    },
  });

  // Grade gate — WAEC prep is Grade 9+. Lower grades never see this surface.
  if (!student || (student.currentGrade ?? 0) < WAEC_MIN_GRADE) redirect("/dashboard");

  const readiness = await getStudentWaecReadinessAll(student.id);
  const assessed = readiness.filter((r) => r.readiness != null);
  const overall =
    assessed.length > 0
      ? Math.round(assessed.reduce((s, r) => s + (r.readiness ?? 0), 0) / assessed.length)
      : null;


  return (
    <ErrorBoundary>
      <main className="home" aria-labelledby="waec-heading">
        <header className="home-top"><div><h1 id="waec-heading">WAEC Prep</h1>
          <p>{overall != null ? `Overall readiness across assessed subjects: ${overall}%` : "Complete lessons or take a placement assessment to see your readiness."}</p></div></header>
        <ul className="pages-cards">{readiness.map((r) => <WaecSubjectCard key={r.subjectId} r={r} />)}</ul>
        <p className="mt-4"><small>Readiness is computed from your mastery across the WAEC syllabus topics for each subject. Subjects with no data yet show a placement prompt. Nothing is estimated.</small></p>
      </main>
    </ErrorBoundary>
  );
}
