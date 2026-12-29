/**
 * D-RET completion claim (spec §3 "Complete"; founder 2026-11-13 ON_TIME / LATE / MISSED; CoS rulings Q1/Q2).
 *
 * Called inside the evidence-write transaction (masteryWriter, DRET on). Contract:
 *  - Only the learner's own open items for the evidence's objective, in their own school, are candidates; they are
 *    locked FOR UPDATE in a stable order (minDueDate, taskId, id) so a racing excuse or duplicate claim serializes.
 *  - States are evaluated on the school calendar at the evidence capture time (occurredAt). Only DUE or MISSED items can be
 *    completed; the earliest such item is claimed. SCHEDULED (not due yet) is never claimed: practice, no credit.
 *  - The completion facts are frozen in the same write: completedAt = occurredAt, completedEvidenceId, dueOnAtCompletion,
 *    lastGraceDayAtCompletion, timeliness. DUE -> ON_TIME -> earnsProbe; MISSED -> LATE -> no probe (no make-up credit).
 *  - No objective -> NO_OBJECTIVE; no school calendar -> CALENDAR_MISSING; a capture time in the future (beyond a small
 *    skew of the server clock) -> FUTURE_CAPTURE. None of these write anything.
 *  - The write is conditional on the item still being open; a lost race is CONFLICT and writes nothing.
 */
import { describe, expect, it, vi } from "vitest";
import { claimRetentionItem } from "@/lib/retention/completionClaim";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const at = (iso: string, hh = "10:00") => new Date(`${iso}T${hh}:00Z`);
type Row = { id: string; taskId: string; minDueDate: string; completedAt: Date | null; excusedAt: Date | null;
  dueOnAtCompletion: string | null; lastGraceDayAtCompletion: string | null; timeliness: string | null };
const row = (id: string, minDueDate: string, taskId = id): Row => ({ id, taskId, minDueDate, completedAt: null, excusedAt: null,
  dueOnAtCompletion: null, lastGraceDayAtCompletion: null, timeliness: null });

function fakeTx(rows: Row[], opts: { calendar?: "none" | "noTerms"; updated?: number; closures?: string[] } = {}) {
  const steps: string[] = [];
  const queries: Array<{ text: string; values: unknown[] }> = [];
  const tx = {
    school: { findUnique: vi.fn(async () => (opts.calendar === "none" ? null : { timezone: "Africa/Monrovia" })) },
    academicYear: { findFirst: vi.fn(async () => (opts.calendar === "noTerms" ? null : { terms: [{ startDate: d("2026-09-07"), endDate: d("2026-12-18") }] })) },
    schoolClosure: { findMany: vi.fn(async () => (opts.closures ?? []).map((date) => ({ date }))) },
    $queryRaw: vi.fn(async (sql: { strings?: readonly string[]; sql?: string; values: unknown[] }) => {
      const text = sql.sql ?? (sql.strings ?? []).join("?");
      queries.push({ text, values: sql.values }); steps.push(/FOR UPDATE/.test(text) ? "lock" : "query");
      return rows;
    }),
    retentionScheduleItem: { updateMany: vi.fn(async (_a: { where: Record<string, unknown>; data: Record<string, unknown> }) => { steps.push("update"); return { count: opts.updated ?? 1 }; }) },
  };
  return { tx, steps, queries };
}
const base = { schoolId: "school-1", studentId: "stu-1", objectiveId: "obj-A", evidenceId: "ev-1" };
const claim = (f: ReturnType<typeof fakeTx>, occurredAt: Date, over: Partial<typeof base & { objectiveId: string | null }> = {}, now = occurredAt) =>
  claimRetentionItem(f.tx as never, { ...base, ...over, occurredAt }, now);

describe("claimRetentionItem", () => {
  it("claims a DUE item ON_TIME, freezing the completion facts in one conditional write, and earns the probe", async () => {
    const f = fakeTx([row("item-1", "2026-11-16")]);
    expect(await claim(f, at("2026-11-17"))).toEqual({ claimed: true, itemId: "item-1", timeliness: "ON_TIME", earnsProbe: true });
    expect(f.steps).toEqual(["lock", "update"]);
    const { where, data } = f.tx.retentionScheduleItem.updateMany.mock.calls[0][0];
    expect(where).toEqual({ id: "item-1", schoolId: "school-1", studentId: "stu-1", completedAt: null, excusedAt: null });
    expect(data).toEqual({ completedAt: at("2026-11-17"), completedEvidenceId: "ev-1", dueOnAtCompletion: "2026-11-16",
      lastGraceDayAtCompletion: "2026-11-19", timeliness: "ON_TIME" });
  });

  it("locks only this learner's open items for this objective in this school, in a stable order", async () => {
    const f = fakeTx([row("item-1", "2026-11-16")]);
    await claim(f, at("2026-11-17"));
    const q = f.queries[0];
    expect(q.text).toMatch(/FROM "RetentionScheduleItem"/);
    expect(q.text).toMatch(/"completedAt" IS NULL/);
    expect(q.text).toMatch(/"excusedAt" IS NULL/);
    expect(q.text).toMatch(/ORDER BY "minDueDate", "taskId", "id"/);
    expect(q.text).toMatch(/FOR UPDATE/);
    expect(q.values).toEqual(["school-1", "stu-1", "obj-A"]);
  });

  it("claims a MISSED item LATE: completion recorded, no probe (no make-up credit)", async () => {
    const f = fakeTx([row("item-1", "2026-11-02")]); // due 11-02, last grace 11-05
    expect(await claim(f, at("2026-11-12"))).toEqual({ claimed: true, itemId: "item-1", timeliness: "LATE", earnsProbe: false });
    expect(f.tx.retentionScheduleItem.updateMany.mock.calls[0][0].data).toMatchObject({ timeliness: "LATE", dueOnAtCompletion: "2026-11-02", lastGraceDayAtCompletion: "2026-11-05" });
  });

  it("never claims a SCHEDULED item (day 6): NOT_DUE_YET, nothing written", async () => {
    const f = fakeTx([row("item-1", "2026-11-16")]);
    expect(await claim(f, at("2026-11-15"))).toEqual({ claimed: false, reason: "NOT_DUE_YET" });
    expect(f.tx.retentionScheduleItem.updateMany).not.toHaveBeenCalled();
  });

  it("a closure on the due day moves it: not claimable on the closure, claimable the next school day", async () => {
    expect(await claim(fakeTx([row("item-1", "2026-11-16")], { closures: ["2026-11-16"] }), at("2026-11-16")))
      .toEqual({ claimed: false, reason: "NOT_DUE_YET" });
    const next = fakeTx([row("item-1", "2026-11-16")], { closures: ["2026-11-16"] });
    expect(await claim(next, at("2026-11-17"))).toMatchObject({ claimed: true, timeliness: "ON_TIME" });
    expect(next.tx.retentionScheduleItem.updateMany.mock.calls[0][0].data).toMatchObject({ dueOnAtCompletion: "2026-11-17" });
  });

  it("claims the earliest DUE-or-MISSED item and skips a SCHEDULED one", async () => {
    const f = fakeTx([row("old", "2026-11-02"), row("now", "2026-11-16"), row("later", "2026-11-30")]);
    expect(await claim(f, at("2026-11-17"))).toMatchObject({ claimed: true, itemId: "old", timeliness: "LATE" });
  });

  it("no open item for the objective: NO_OPEN_ITEM", async () => {
    expect(await claim(fakeTx([]), at("2026-11-17"))).toEqual({ claimed: false, reason: "NO_OPEN_ITEM" });
  });

  it("no objective on the evidence: NO_OBJECTIVE, with no read at all", async () => {
    const f = fakeTx([row("item-1", "2026-11-16")]);
    expect(await claim(f, at("2026-11-17"), { objectiveId: null })).toEqual({ claimed: false, reason: "NO_OBJECTIVE" });
    expect(f.tx.$queryRaw).not.toHaveBeenCalled();
  });

  it("no school calendar or no active year: CALENDAR_MISSING (fail closed), nothing written", async () => {
    for (const calendar of ["none", "noTerms"] as const) {
      const f = fakeTx([row("item-1", "2026-11-16")], { calendar });
      expect(await claim(f, at("2026-11-17"))).toEqual({ claimed: false, reason: "CALENDAR_MISSING" });
      expect(f.tx.retentionScheduleItem.updateMany).not.toHaveBeenCalled();
    }
  });

  it("a capture time in the future of the server clock is refused: FUTURE_CAPTURE, no read", async () => {
    const f = fakeTx([row("item-1", "2026-11-16")]);
    expect(await claim(f, at("2026-11-17", "12:00"), {}, at("2026-11-17", "10:00"))).toEqual({ claimed: false, reason: "FUTURE_CAPTURE" });
    expect(f.tx.$queryRaw).not.toHaveBeenCalled();
  });

  it("a conditional write that matches nothing is CONFLICT", async () => {
    expect(await claim(fakeTx([row("item-1", "2026-11-16")], { updated: 0 }), at("2026-11-17"))).toEqual({ claimed: false, reason: "CONFLICT" });
  });
});
