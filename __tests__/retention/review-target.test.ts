/**
 * D-RET targeted review (founder decision 2026-11-14, T1-DRET-SURFACE-DECISIONS-20261114.md).
 * A learner opens a due review: next-action receives ?retentionItemId. resolveRetentionReviewTarget decides, on the
 * server clock, whether that hint may restrict the governed decision, and to which candidates:
 *  - only with DRET_ENABLED (off -> DISABLED and nothing is read);
 *  - only the learner's OWN item (schoolId + Student.id in the query), else NOT_AVAILABLE (non-disclosing);
 *  - only DUE (credit possible) or MISSED (a late review, no credit); SCHEDULED / DONE / EXCUSED / CALENDAR_MISSING
 *    are NOT_AVAILABLE; no calendar at all is NOT_AVAILABLE (fail closed);
 *  - the candidates are exactly the governed inventory activities for the item's objective in the learner's release;
 *    an objective without a reviewed resource (or outside the cell) is NO_RESOURCE, never an unrelated activity;
 *  - a stable per-item idempotency key within the decision store's 128-char limit.
 */
import { describe, expect, it, vi } from "vitest";
import { resolveRetentionReviewTarget } from "@/lib/retention/reviewTarget";
import { publishedReleaseForLearner } from "@/lib/learning-authority/publishedReleases";
import { governedInventoryForRelease, resolveObjective } from "@/lib/learning-authority/governedInventoryRuntime";

const release = publishedReleaseForLearner(4)!;
const inventory = governedInventoryForRelease(release);
const governedObjective = inventory.concepts.map((c) => c.objectiveId).find((o) => resolveObjective(inventory, o).status === "GOVERNED")!;
const expected = (() => {
  const r = resolveObjective(inventory, governedObjective);
  if (r.status !== "GOVERNED") throw new Error("fixture");
  return r.activities.map((a) => `${a.bindingId}:${a.evidenceType.toLowerCase()}`).sort();
})();

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const at = (iso: string) => new Date(`${iso}T10:00:00Z`);
function row(over: Record<string, unknown> = {}) {
  return { id: "item-1", schoolId: "school-1", studentId: "stu-1", classId: "class-1", objectiveId: governedObjective, minDueDate: "2026-11-16",
    completedAt: null, excusedAt: null, dueOnAtCompletion: null, lastGraceDayAtCompletion: null, timeliness: null, ...over };
}
function fakeDb(found: unknown, cal: { year?: unknown; enrolled?: boolean } = {}) {
  return {
    // founder gate-3 R2: the learner must still be enrolled in the item's class (default: enrolled)
    enrollment: { findFirst: vi.fn(async () => (cal.enrolled === false ? null : { id: "enr-1" })) },
    school: { findUnique: vi.fn(async () => ({ timezone: "Africa/Monrovia" })) },
    academicYear: { findFirst: vi.fn(async () => ("year" in cal ? cal.year : { terms: [{ startDate: d("2026-09-07"), endDate: d("2026-12-18") }] })) },
    schoolClosure: { findMany: vi.fn(async () => []) },
    retentionScheduleItem: { findFirst: vi.fn(async () => found) },
  };
}
const scope = { schoolId: "school-1", studentId: "stu-1" };
const on = { enabled: true };

describe("resolveRetentionReviewTarget", () => {
  it("DRET off: DISABLED and nothing is read", async () => {
    const db = fakeDb(row());
    expect(await resolveRetentionReviewTarget(db as never, scope, "item-1", at("2026-11-16"), release, { enabled: false })).toEqual({ ok: false, code: "DISABLED" });
    expect(db.retentionScheduleItem.findFirst).not.toHaveBeenCalled();
  });

  it("reads only the learner's own item (school + Student.id in the query); a foreign or unknown id is NOT_AVAILABLE", async () => {
    const db = fakeDb(null);
    expect(await resolveRetentionReviewTarget(db as never, scope, "item-x", at("2026-11-16"), release, on)).toEqual({ ok: false, code: "NOT_AVAILABLE" });
    expect(db.retentionScheduleItem.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "item-x", schoolId: "school-1", studentId: "stu-1" } }));
  });

  it("rejects a malformed hint before any read", async () => {
    const db = fakeDb(row());
    for (const bad of ["", "x".repeat(200), 42 as unknown as string]) {
      expect(await resolveRetentionReviewTarget(db as never, scope, bad, at("2026-11-16"), release, on)).toEqual({ ok: false, code: "NOT_AVAILABLE" });
    }
    expect(db.retentionScheduleItem.findFirst).not.toHaveBeenCalled();
  });

  it("DUE: restricts to exactly the objective's governed candidates, with credit possible and a stable short idempotency key", async () => {
    const out = await resolveRetentionReviewTarget(fakeDb(row()) as never, scope, "item-1", at("2026-11-16"), release, on);
    expect(out).toMatchObject({ ok: true, itemId: "item-1", objectiveId: governedObjective, state: "DUE", earnsRetentionCredit: true });
    if (!out.ok) throw new Error("unreachable");
    expect([...out.candidateIds].sort()).toEqual(expected);
    expect(out.idempotencyKey).toMatch(/^student-retention-review-v1:[0-9a-f]{32}$/);
    const again = await resolveRetentionReviewTarget(fakeDb(row()) as never, scope, "item-1", at("2026-11-17"), release, on);
    expect(again.ok && again.idempotencyKey).toBe(out.idempotencyKey);
  });

  it("MISSED: a late review is allowed but earns no retention credit", async () => {
    const out = await resolveRetentionReviewTarget(fakeDb(row()) as never, scope, "item-1", at("2026-11-24"), release, on);
    expect(out).toMatchObject({ ok: true, state: "MISSED", earnsRetentionCredit: false });
  });

  it("SCHEDULED (day 6), DONE, EXCUSED and CALENDAR_MISSING are NOT_AVAILABLE", async () => {
    const cases: Array<[unknown, Date, { year?: unknown }?]> = [
      [row(), at("2026-11-15")],
      [row({ completedAt: at("2026-11-16"), dueOnAtCompletion: "2026-11-16", lastGraceDayAtCompletion: "2026-11-19", timeliness: "ON_TIME" }), at("2026-11-17")],
      [row({ excusedAt: at("2026-11-16") }), at("2026-11-17")],
      [row(), at("2026-11-16"), { year: null }],
    ];
    for (const [found, now, cal] of cases) {
      expect(await resolveRetentionReviewTarget(fakeDb(found, cal) as never, scope, "item-1", now, release, on)).toEqual({ ok: false, code: "NOT_AVAILABLE" });
    }
  });

  it("an objective with no reviewed resource (or outside the release cell) is NO_RESOURCE, never another activity", async () => {
    const out = await resolveRetentionReviewTarget(fakeDb(row({ objectiveId: "LR-NOT-IN-CELL-99" })) as never, scope, "item-1", at("2026-11-16"), release, on);
    expect(out).toEqual({ ok: false, code: "NO_RESOURCE" });
  });

  it("founder gate-3 R2: a record of a class the learner has left is NOT_AVAILABLE (history, not reviewable)", async () => {
    const db = fakeDb(row(), { enrolled: false });
    expect(await resolveRetentionReviewTarget(db as never, scope, "item-1", at("2026-11-16"), release, on)).toEqual({ ok: false, code: "NOT_AVAILABLE" });
    expect(db.enrollment.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { studentId: "stu-1", classId: "class-1" } }));
  });
});
