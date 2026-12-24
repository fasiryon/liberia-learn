import Link from "next/link";
import { LessonHomework } from "@/components/teacher/LessonHomework";

/** One taught lesson's homework. The server decides who may read it or give it. */
export default function HomeworkForLessonPage({ params }: { params: { id: string } }) {
  return (
    <main className="min-h-screen bg-[var(--ll-bg)] p-6 text-[var(--ll-text)]">
      <div className="mx-auto max-w-2xl space-y-6">
        <Link href="/teacher/schedule" className="text-sm text-[var(--ll-text-muted)] hover:text-[var(--ll-yellow)]">← Back to schedule</Link>
        <h1 className="text-2xl font-bold">Give homework</h1>
        <LessonHomework scheduledWorkId={params.id} />
      </div>
    </main>
  );
}
