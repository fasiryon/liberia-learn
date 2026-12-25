import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { TeacherReviewLoader } from "@/components/teacher/TeacherReviewLoader";

export const dynamic = "force-dynamic";

/** GAM G-3 teacher review. Authorization is enforced by the class-scoped API routes this page calls. */
export default async function TeacherClassReviewPage({ params }: { params: { id: string } }) {
  await requireRole("TEACHER", "ADMIN");
  return (
    <main className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)]">
      <div className="mx-auto max-w-5xl px-4 py-6">
        <Link href={`/teacher/class/${encodeURIComponent(params.id)}/students`} className="text-sm text-[var(--ll-silver)] hover:underline">
          ← Back to class
        </Link>
        <h1 className="mb-1 mt-3 text-2xl font-bold">Review work</h1>
        <p className="mb-6 text-sm text-[var(--ll-text-muted)]">
          AI scores are suggestions. A mark becomes official only when you approve or enter it.
        </p>
        <TeacherReviewLoader classId={params.id} />
      </div>
    </main>
  );
}
