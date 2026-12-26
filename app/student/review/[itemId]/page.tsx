import { notFound } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { GovernedActivity } from "@/components/student/learn/GovernedActivity";
import { isDretEnabled } from "@/lib/retention/scheduleItems";

// D-RET targeted review (founder decision 2026-11-14). The page only carries the id: the governed next-action route
// decides ownership, DUE/MISSED, the objective's candidates and credit, and refuses anything else without disclosure.
// With DRET_ENABLED off the page does not exist.
export const dynamic = "force-dynamic";
export const metadata = { title: "Review | LiberiaLearn", robots: { index: false, follow: false } };

export default function RetentionReviewPage({ params }: { params: { itemId: string } }) {
  noStore();
  if (!isDretEnabled()) notFound();
  const itemId = decodeURIComponent(params.itemId ?? "");
  if (!itemId || itemId.length > 128) notFound();
  return <main id="main-content" className="pdv2-page" data-retention-review-page="">
    <GovernedActivity retentionItemId={itemId} />
    <p><a href="/learn/day">Back to my school day</a></p>
  </main>;
}
