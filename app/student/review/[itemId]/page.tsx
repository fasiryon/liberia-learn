import { notFound, redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { GovernedActivity } from "@/components/student/learn/GovernedActivity";
import { isDretEnabled } from "@/lib/retention/scheduleItems";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { pendingVerificationItemIds } from "@/lib/retention/offlinePending";

// D-RET targeted review (founder decision 2026-11-14). The page only carries the id: the governed next-action route
// decides ownership, DUE/MISSED, the objective's candidates and credit, and refuses anything else without disclosure.
// With DRET_ENABLED off the page does not exist.
export const dynamic = "force-dynamic";
export const metadata = { title: "Review | LiberiaLearn", robots: { index: false, follow: false } };

export default async function RetentionReviewPage({ params }: { params: { itemId: string } }) {
  noStore();
  if (!isDretEnabled()) notFound();
  const itemId = decodeURIComponent(params.itemId ?? "");
  if (!itemId || itemId.length > 128) notFound();
  const user = await requireRole("STUDENT");
  if (!user.schoolId) notFound();
  const student = await prisma.student.findFirst({ where: { userId: user.id, user: { schoolId: user.schoolId } }, select: { id: true } });
  if (!student) notFound();
  const pending = await pendingVerificationItemIds(prisma, { schoolId: user.schoolId, studentId: student.id });
  if (pending.has(itemId)) redirect("/student/offline-status");
  return <main id="main-content" className="pdv2-page" data-retention-review-page="">
    <GovernedActivity retentionItemId={itemId} />
    <p><a href="/learn/day">Back to my school day</a></p>
  </main>;
}
