import { notFound } from "next/navigation";
import GroundedQueryConsole from "@/components/rag/GroundedQueryConsole";
import { requireUser } from "@/lib/auth";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";

export default async function AdminRagPage() {
  const user = await requireUser();

  if (!(await isAiHelperOpen())) {
    notFound();
  }

  if (user.role !== "ADMIN" && user.role !== "TEACHER") {
    notFound();
  }

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] px-6 py-10 text-[var(--ll-text-faint)]">
      <GroundedQueryConsole />
    </main>
  );
}
