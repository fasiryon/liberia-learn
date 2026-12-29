/**
 * D-RET targeted review, client side (pure helpers used by components/student/learn/GovernedActivity.tsx; this repo has
 * no jsdom). Without a retentionItemId everything is exactly today's request/body/cache key. With one: the id travels
 * on GET (query) and POST (body), the offline read-only cache is partitioned per review item, and the review label is
 * read only from a well-formed server `retentionReview` (DUE earns credit; MISSED is a late review without credit).
 */
import { describe, expect, it } from "vitest";
import { governedActionUrl, governedSubmitBody, governedCacheKey, retentionReviewOf } from "@/components/student/learn/governedReview";

const action = { decisionId: "d-1", sessionId: "d-1", item: { id: "item-a", version: "1.0.0" } };

describe("governed review client helpers", () => {
  it("without a review id: today's URL, body and cache key", () => {
    expect(governedActionUrl()).toBe("/api/student/learning-authority/next-action");
    expect(governedSubmitBody(action, 2, ["number-line"])).toEqual({ decisionId: "d-1", sessionId: "d-1", itemId: "item-a",
      itemVersion: "1.0.0", answerIndex: 2, toolsUsed: ["number-line"] });
    expect(governedCacheKey("base")).toBe("base");
    expect(governedCacheKey(null)).toBeNull();
  });

  it("with a review id: query on GET, field on POST, encoded, separate cache partition", () => {
    expect(governedActionUrl("it em/1")).toBe("/api/student/learning-authority/next-action?retentionItemId=it%20em%2F1");
    expect(governedSubmitBody(action, 0, [], "item-1")).toMatchObject({ retentionItemId: "item-1", answerIndex: 0 });
    expect(governedCacheKey("base", "item-1")).toBe("base:review:item-1");
    expect(governedCacheKey(null, "item-1")).toBeNull();
  });

  it("reads the review label only from a well-formed server field", () => {
    expect(retentionReviewOf({ retentionReview: { itemId: "i", state: "DUE", earnsRetentionCredit: true } })).toEqual({ state: "DUE", earnsRetentionCredit: true });
    expect(retentionReviewOf({ retentionReview: { itemId: "i", state: "MISSED", earnsRetentionCredit: false } })).toEqual({ state: "MISSED", earnsRetentionCredit: false });
    for (const bad of [undefined, null, {}, { retentionReview: { state: "DONE", earnsRetentionCredit: true } },
      { retentionReview: { state: "MISSED", earnsRetentionCredit: true } }, { retentionReview: { state: "DUE" } }]) {
      expect(retentionReviewOf(bad)).toBeNull();
    }
  });
});
