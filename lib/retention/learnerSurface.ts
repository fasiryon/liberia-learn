/**
 * D-RET learner surface view model (spec §2 Learner, /learn/day). Pure: input is learnerRetentionItems() output, which
 * is already only the learner's own DUE/MISSED items and never before dueOn. Learner words only (no codes).
 * MISSED is late with no credit, never "failed" (founder 2026-11-13). Extension work is optional, never required.
 */
import type { LearnerRetentionItem } from "./reads";
import { RETENTION_OFFLINE_COPY } from "./offlineCopy";

export type DueReviewCard = Readonly<{ id: string; href: string; title: string; note: string; optional: boolean; late: boolean }>;

export function toDueReviewCards(items: readonly LearnerRetentionItem[]): DueReviewCard[] {
  const cards = items.map((item) => {
    if (item.state === "PENDING_VERIFICATION") return Object.freeze({ id: item.id, href: "/student/offline-status",
      title: RETENTION_OFFLINE_COPY.pending, note: RETENTION_OFFLINE_COPY.pendingBody, optional: item.optional, late: false });
    const late = item.state === "MISSED";
    const note = late
      ? "This review is late. You can still practise it, but it no longer counts as a check that you remember."
      : item.optional
        ? "Extra practice from an earlier lesson. It is your choice."
        : "From an earlier lesson. Finishing it counts as a check that you still remember.";
    return Object.freeze({ id: item.id, href: `/student/review/${encodeURIComponent(item.id)}`,
      title: item.optional ? "Extra practice (optional)" : "Review", note, optional: item.optional, late });
  });
  // Required before optional; within each, the reads' order (due date, then task) is kept.
  return [...cards.filter((c) => !c.optional), ...cards.filter((c) => c.optional)];
}
