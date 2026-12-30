import { notFound } from "next/navigation";
import GroundedQueryConsole from "@/components/rag/GroundedQueryConsole";
import { requireUser } from "@/lib/auth";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";
import { TeacherDashboardBackLink } from "@/app/teacher/TeacherDashboardBackLink";

export default async function TeacherRagPage() {
  const user = await requireUser();

  if (!(await isAiHelperOpen())) {
    notFound();
  }

  if (user.role !== "TEACHER" && user.role !== "ADMIN") {
    notFound();
  }

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] px-6 py-10 text-[var(--ll-text-faint)]">
      <TeacherDashboardBackLink />
      <GroundedQueryConsole />
    </main>
  );
}
