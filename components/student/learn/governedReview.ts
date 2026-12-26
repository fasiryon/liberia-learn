/**
 * D-RET targeted review, client helpers for GovernedActivity (founder decision 2026-11-14). Without a retentionItemId
 * every value is exactly today's. The server decides everything (ownership, DUE/MISSED, candidates, credit); the client
 * only carries the id and displays the server's `retentionReview` label.
 */
const ENDPOINT = "/api/student/learning-authority/next-action";

export type RetentionReviewLabel = Readonly<{ state: "DUE" | "MISSED"; earnsRetentionCredit: boolean }>;

export const governedActionUrl = (retentionItemId?: string) =>
  retentionItemId ? `${ENDPOINT}?retentionItemId=${encodeURIComponent(retentionItemId)}` : ENDPOINT;

export function governedSubmitBody(
  action: Readonly<{ decisionId: string; sessionId: string; item: Readonly<{ id: string; version: string }> }>,
  answerIndex: number, toolsUsed: readonly string[], retentionItemId?: string,
) {
  return { decisionId: action.decisionId, sessionId: action.sessionId, itemId: action.item.id, itemVersion: action.item.version,
    answerIndex, toolsUsed: [...toolsUsed], ...(retentionItemId ? { retentionItemId } : {}) };
}

/** The read-only offline cache is partitioned per review item so a review never shows as the ordinary activity. */
export const governedCacheKey = (base: string | null, retentionItemId?: string) =>
  base === null ? null : retentionItemId ? `${base}:review:${retentionItemId}` : base;

/** DUE earns credit; MISSED is a late review that never does. Anything else is not a review label. */
export function retentionReviewOf(data: unknown): RetentionReviewLabel | null {
  const review = (data as { retentionReview?: { state?: unknown; earnsRetentionCredit?: unknown } } | null | undefined)?.retentionReview;
  if (!review || typeof review.earnsRetentionCredit !== "boolean") return null;
  if (review.state === "DUE") return { state: "DUE", earnsRetentionCredit: review.earnsRetentionCredit };
  if (review.state === "MISSED" && review.earnsRetentionCredit === false) return { state: "MISSED", earnsRetentionCredit: false };
  return null;
}
