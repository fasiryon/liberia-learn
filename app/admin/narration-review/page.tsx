import { redirect } from "next/navigation";
import { getOptionalUser } from "@/lib/auth";
import { narrationListeners } from "@/lib/audio/narrationCheck";
import { isRerecordOpen, listHeldNarration } from "@/lib/audio/narrationReview";
import { NarrationReviewClient } from "./NarrationReviewClient";

export const dynamic = "force-dynamic";

export default async function NarrationReviewPage() {
  const user = await getOptionalUser();
  if (user?.role !== "ADMIN" || user.isPlatformAdmin !== true) redirect("/admin");
  const listener = narrationListeners().includes(user.id);
  const held = listener ? await listHeldNarration() : null;
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-1 py-6 text-[var(--ll-text)]">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">Listen and approve</h1>
        <p className="text-sm text-[var(--ll-text-muted)]">Students can&apos;t hear these recordings until you approve them.</p>
      </header>
      {held ? <NarrationReviewClient total={held.total} lessons={held.lessons} canRerecord={isRerecordOpen()} /> : (
        <section className="space-y-2 rounded-xl border border-[var(--ll-border)] p-4 text-sm">
          <h2 className="font-semibold">Your account can&apos;t approve recordings yet</h2>
          <p>To be added, send this account code to the person who manages LiberiaLearn&apos;s settings:</p>
          <p><code className="select-all break-all rounded bg-black/10 px-2 py-1">{user.id}</code></p>
        </section>
      )}
    </main>
  );
}
