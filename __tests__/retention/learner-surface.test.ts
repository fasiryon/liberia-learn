/**
 * D-RET learner surface view model (spec §2 Learner, U3 /learn/day). Input is learnerRetentionItems() output (already
 * DUE/MISSED only, own items, never before dueOn). Cards link to the targeted review page; required reviews come first;
 * extension items are marked optional, never required; MISSED is shown as late with no credit (not as failure).
 * Learner-facing words only: no objective codes, task ids or package internals.
 */
import { describe, expect, it } from "vitest";
import { toDueReviewCards } from "@/lib/retention/learnerSurface";

const base = { contentId: "c-1", taskId: "t-1", objectiveId: "LR-MATH-G4_6-02", component: "RETENTION_REVIEW", optional: false,
  state: "DUE" as const, dueOn: "2026-11-16", missedSince: null, late: false, earnsRetentionCredit: true };

describe("toDueReviewCards", () => {
  it("links each item to its targeted review page (id encoded)", () => {
    expect(toDueReviewCards([{ ...base, id: "item 1" }])[0].href).toBe("/student/review/item%201");
  });

  it("required first, then optional; late items say so without failure wording; no internal codes in text", () => {
    const cards = toDueReviewCards([
      { ...base, id: "ext", component: "EXTENSION", optional: true, taskId: "t-0" },
      { ...base, id: "late", state: "MISSED", late: true, earnsRetentionCredit: false, missedSince: "2026-11-20", taskId: "t-2" },
      { ...base, id: "due", taskId: "t-3" },
    ]);
    expect(cards.map((c) => c.id)).toEqual(["late", "due", "ext"]);
    const [late, due, ext] = cards;
    expect(due).toMatchObject({ optional: false, late: false, title: "Review" });
    expect(due.note).toMatch(/counts as a check that you still remember/);
    expect(late).toMatchObject({ late: true, optional: false });
    expect(late.note).toMatch(/late/i);
    expect(late.note).not.toMatch(/fail|missed/i);
    expect(ext).toMatchObject({ optional: true, title: "Extra practice (optional)" });
    for (const c of cards) expect(`${c.title} ${c.note}`).not.toMatch(/LR-|t-\d|RETENTION_REVIEW|EXTENSION/);
  });

  it("an empty list stays empty (nothing rendered)", () => { expect(toDueReviewCards([])).toEqual([]); });
  it("a preserved pending-verification submission is never presented as late, practice or promised credit", () => {
    const card = toDueReviewCards([{ ...base, id: "pending", state: "PENDING_VERIFICATION", late: false, earnsRetentionCredit: false }])[0];
    expect(card).toMatchObject({ title: "Pending verification", href: "/student/offline-status", late: false });
    expect(card.note).not.toMatch(/late|practice|counts as/i);
    expect(card.note).toMatch(/verification/i);
  });
});
