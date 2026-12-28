import { getServerSession } from "next-auth";
import { redirect, notFound } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { waecSubjectFromSlug, waecSlug } from "@/lib/waec/syllabus";
import { WAEC_MIN_GRADE } from "@/lib/waec/eligibility";
import { WaecPracticeClient } from "@/components/waec/WaecPracticeClient";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export const dynamic = "force-dynamic";

export default async function WaecPracticePage({ params }: { params: { subject: string } }) {
  const subject = waecSubjectFromSlug(params.subject);
  if (!subject || subject.masterySubject === null) notFound();

  const session = (await getServerSession(authOptions)) as { user?: { id?: string; role?: string; name?: string | null } } | null;
  if (!session?.user?.id) redirect("/login");
  if (session.user.role === "TEACHER") redirect("/teacher");
  if (session.user.role === "ADMIN") redirect("/admin");

  const student = await prisma.student.findFirst({
    where: { userId: session.user.id },
    select: { id: true, currentGrade: true },
  });
  if (!student || (student.currentGrade ?? 0) < WAEC_MIN_GRADE) redirect("/dashboard");

  const slug = waecSlug(subject.id);

  return (
    <ErrorBoundary>
      <main className="home pages-narrow" aria-labelledby="waec-practice-heading">
        <header className="home-top"><div><h1 id="waec-practice-heading">{subject.name} practice</h1><p>WAEC Prep</p></div><InteractiveButton href={`/student/waec/${slug}`}>Back to {subject.name}</InteractiveButton></header>
        <WaecPracticeClient slug={slug} subjectName={subject.name} />
      </main>
    </ErrorBoundary>
  );
}
