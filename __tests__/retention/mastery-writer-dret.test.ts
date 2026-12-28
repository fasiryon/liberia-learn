/**
 * D-RET x masteryWriter (CoS decision 2, 2026-11-13; spec §3 "Complete": item and evidence in one transaction).
 *
 *  - DRET_ENABLED off: appendCanonicalMasteryUpdate behaves exactly as today. No transaction, no retention read or
 *    claim; retentionProbe comes from the existing 7-day rule only. (The unchanged __tests__/learning-state/
 *    mastery-writer.test.ts is the behavioural regression for this path.)
 *  - DRET_ENABLED on: the evidence write and the retention claim commit in ONE transaction. retentionProbe =
 *    existing eligibility (prior same-concept success >= 7 days earlier) AND an ON_TIME claim. D-RET only ever NARROWS
 *    the probe: an ON_TIME claim never creates a probe the 7-day rule would refuse (replay would throw). LATE, NOT_DUE_YET,
 *    NO_OBJECTIVE etc. write the evidence with retentionProbe false. The objective comes only from the server-validated
 *    governed evidence envelope. A duplicate evidence id never claims twice; a concurrent duplicate insert (P2002) rolls
 *    the transaction (and its claim) back and returns the persisted attempt. A claim error fails the write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  store: [] as Record<string, any>[],
  create: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), studentFindFirst: vi.fn(),
  txCreate: vi.fn(), txFindUnique: vi.fn(), transaction: vi.fn(),
  claim: vi.fn(), toCanonical: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    learningEvent: { create: m.create, findMany: m.findMany, findUnique: m.findUnique },
    student: { findFirst: m.studentFindFirst },
    $transaction: m.transaction,
  },
}));
vi.mock("@/lib/retention/completionClaim", () => ({ claimRetentionItem: m.claim }));
vi.mock("@/lib/learning-evidence/evidenceContract", async (orig) => ({
  ...(await orig<typeof import("@/lib/learning-evidence/evidenceContract")>()),
  toCanonicalMasteryEvidence: m.toCanonical,
}));

import { appendCanonicalMasteryUpdate, createGovernedMasteryEvidence } from "@/lib/learning-state/masteryWriter";
import type { GovernedMasteryEvidence } from "@/lib/learning-state/studentLearningModel";

/** The writer returns the governed evidence event (the union also covers misconception reviews). */
const evId = (out: { update: { event: unknown } }) => (out.update.event as GovernedMasteryEvidence).evidenceId;

const admission = { decision: "ACCEPTED" as const, reason: "governed_evidence_admitted", bindingId: "g4-frac-bind-equal-parts-v1",
  policyVersion: "1.0.0", toolPolicyVersion: "1.0.0", legacyMasteryProjectionAllowed: false as const };
const base = { schoolId: "school-a", studentId: "student-a", studentUserId: "user-a", sessionId: "sealed-session-a",
  itemId: "g4-frac-diagnostic-equal-parts", itemVersion: "1.0.0", selectedAnswerIndex: 2, occurredAt: "2026-01-01T00:00:00.000Z", admission };
/** The delayed attempt: 7 days after a correct first attempt, so the 7-day rule makes it probe-eligible. */
const delayed = { ...base, sessionId: "sealed-session-b", occurredAt: "2026-01-08T00:00:00.000Z", selectedAnswerIndex: 0 };
/** A governed envelope whose canonical form is the plain evidence; only its objective matters to D-RET. */
const governed = (input: typeof base, objectiveId = "obj-A") => {
  const canonical = createGovernedMasteryEvidence(input);
  m.toCanonical.mockReturnValueOnce(canonical);
  return { ...input, governedEvidence: { objective: { conceptId: canonical.scope.conceptId, objectiveId } } as never };
};
const txClient = { learningEvent: { create: m.txCreate, findUnique: m.txFindUnique } };

beforeEach(() => {
  vi.clearAllMocks();
  m.store.length = 0;
  const insert = async ({ data }: { data: Record<string, any> }) => {
    if (m.store.some((r) => r.id === data.id)) throw Object.assign(new Error("dup"), { code: "P2002" });
    m.store.push(data); return data;
  };
  const read = async ({ where }: { where: { id: string } }) => m.store.find((r) => r.id === where.id) ?? null;
  m.create.mockImplementation(insert); m.txCreate.mockImplementation(insert);
  m.findUnique.mockImplementation(read); m.txFindUnique.mockImplementation(read);
  m.findMany.mockImplementation(async ({ where }: { where: { occurredAt?: { lte?: Date } } }) =>
    m.store.filter((r) => !where.occurredAt?.lte || r.occurredAt <= where.occurredAt.lte).map((r) => ({ ...r })));
  m.studentFindFirst.mockResolvedValue({ id: "student-a" });
  m.transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(txClient));
  m.claim.mockResolvedValue({ claimed: false, reason: "NO_OPEN_ITEM" });
});
afterEach(() => { delete process.env.DRET_ENABLED; });

describe("DRET off: masteryWriter unchanged", () => {
  it("never opens a transaction or claims; the 7-day rule alone sets the probe", async () => {
    delete process.env.DRET_ENABLED;
    await appendCanonicalMasteryUpdate(base);
    const second = await appendCanonicalMasteryUpdate(governed(delayed));
    expect(second.update.event).toMatchObject({ retentionProbe: true });
    expect(m.transaction).not.toHaveBeenCalled();
    expect(m.claim).not.toHaveBeenCalled();
    expect(m.create).toHaveBeenCalledTimes(2);
  });
  it("an explicit DRET_ENABLED=false is the same as unset", async () => {
    process.env.DRET_ENABLED = "false";
    await appendCanonicalMasteryUpdate(base);
    expect((await appendCanonicalMasteryUpdate(delayed)).update.event).toMatchObject({ retentionProbe: true });
    expect(m.transaction).not.toHaveBeenCalled();
  });
});

describe("DRET on: evidence + claim in one transaction", () => {
  beforeEach(() => { process.env.DRET_ENABLED = "true"; });

  it("ON_TIME claim + 7-day eligibility -> retentionProbe true; the claim and the insert use the transaction client", async () => {
    await appendCanonicalMasteryUpdate(base);
    m.claim.mockResolvedValueOnce({ claimed: true, itemId: "item-1", timeliness: "ON_TIME", earnsProbe: true });
    const out = await appendCanonicalMasteryUpdate(governed(delayed));
    expect(out.update.event).toMatchObject({ retentionProbe: true });
    expect(out.duplicate).toBe(false);
    const [tx, claimInput] = m.claim.mock.calls.at(-1)!;
    expect(tx).toBe(txClient);
    expect(claimInput).toMatchObject({ schoolId: "school-a", studentId: "student-a", objectiveId: "obj-A",
      evidenceId: evId(out), occurredAt: new Date(delayed.occurredAt) });
    expect(m.txCreate).toHaveBeenCalledTimes(2);
    expect(m.create).not.toHaveBeenCalled();
    expect(m.txCreate.mock.calls.at(-1)![0].data.metadata.canonicalEvent).toMatchObject({ retentionProbe: true });
  });

  it.each<[Record<string, unknown>, string]>([
    [{ claimed: true, itemId: "item-1", timeliness: "LATE", earnsProbe: false }, "LATE"],
    [{ claimed: false, reason: "NOT_DUE_YET" }, "NOT_DUE_YET"],
    [{ claimed: false, reason: "NO_OPEN_ITEM" }, "NO_OPEN_ITEM"],
    [{ claimed: false, reason: "CALENDAR_MISSING" }, "CALENDAR_MISSING"],
  ])("a 7-day-eligible attempt without an ON_TIME claim (%j) is written with retentionProbe false", async (result) => {
    await appendCanonicalMasteryUpdate(base);
    m.claim.mockResolvedValueOnce(result);
    const out = await appendCanonicalMasteryUpdate(governed(delayed));
    expect(out.update.event).toMatchObject({ retentionProbe: false });
    expect(m.store.find((r) => r.id === evId(out))).toBeTruthy();
  });

  it("without a governed envelope the claim gets no objective (fails closed): no probe", async () => {
    await appendCanonicalMasteryUpdate(base);
    const out = await appendCanonicalMasteryUpdate(delayed);
    expect(m.claim.mock.calls.at(-1)![1]).toMatchObject({ objectiveId: null });
    expect(out.update.event).toMatchObject({ retentionProbe: false });
  });

  it("never loosens: an ON_TIME claim on an attempt the 7-day rule refuses keeps retentionProbe false", async () => {
    m.claim.mockResolvedValueOnce({ claimed: true, itemId: "item-1", timeliness: "ON_TIME", earnsProbe: true });
    const out = await appendCanonicalMasteryUpdate(governed(base));
    expect(out.update.event).toMatchObject({ retentionProbe: false });
  });

  it("a duplicate evidence id returns the persisted attempt and never claims again", async () => {
    const first = await appendCanonicalMasteryUpdate(governed(base));
    m.claim.mockClear();
    const again = await appendCanonicalMasteryUpdate(governed(base));
    expect(again.duplicate).toBe(true);
    expect(evId(again)).toBe(evId(first));
    expect(m.claim).not.toHaveBeenCalled();
  });

  it("a concurrent duplicate insert (P2002 in the transaction) rolls back and returns the persisted attempt", async () => {
    const first = await appendCanonicalMasteryUpdate(governed(base));
    m.txFindUnique.mockResolvedValueOnce(null); // not yet visible inside this transaction
    const again = await appendCanonicalMasteryUpdate(governed(base));
    expect(again.duplicate).toBe(true);
    expect(evId(again)).toBe(evId(first));
  });

  it("a claim error fails the whole write: no evidence persisted", async () => {
    m.claim.mockRejectedValueOnce(new Error("claim failed"));
    await expect(appendCanonicalMasteryUpdate(governed(base))).rejects.toThrow("claim failed");
    expect(m.store).toHaveLength(0);
  });
});
