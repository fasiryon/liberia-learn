/**
 * D-RET x the REAL appendCanonicalMasteryUpdate in native PostgreSQL at connection_limit=1 (Atlas pre-review fe2a07c2
 * gap; FD-1). No mocks: real governed envelopes (createGovernedEvidence over GRADE4_MATH_ONTOLOGY_RELEASE), the real
 * writer, the real claim and calendar, the migration's CHECKs + preserve-facts trigger. Proves the canonical evidence
 * row and the retention claim commit or roll back TOGETHER:
 *   - ON_TIME claim + retentionProbe in one commit; a replay is a duplicate that never claims a second item;
 *   - LATE (MISSED) claim writes the evidence with retentionProbe false despite 7-day eligibility;
 *   - an evidence-insert failure after the claim rolls the claim back (item stays open), and a retry then succeeds;
 *   - a concurrent insert of the same evidence (P2002) rolls this transaction's claim back; the persisted attempt wins;
 *   - two writes through the single app connection at once both finish (no self-deadlock).
 * Gate: LL_DRET_DB_TEST=1, disposable loopback PostgreSQL whose db name contains dret/test, connection_limit=1.
 * All evidence is dated in the past: the claim refuses future capture against the real clock.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { GRADE4_MATH_ONTOLOGY_RELEASE, deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";
import { createGovernedEvidence } from "@/lib/learning-evidence/evidenceContract";

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_DRET_DB_TEST === "1" && ["postgres:", "postgresql:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && /(?:dret|test)/i.test(url.pathname) &&
    url.searchParams.get("connection_limit") === "1";
} catch { /* No disposable PostgreSQL target. */ }
if (process.env.LL_DRET_DB_TEST === "1" && !admitted) throw new Error("D-RET native requires disposable loopback PostgreSQL with connection_limit=1");

const release = GRADE4_MATH_ONTOLOGY_RELEASE;
const identity = deterministicReleaseIdentity(release);
const binding = release.bindings[0];
const item = release.items.find((candidate) => candidate.id === binding.itemId)!;
const admission = { decision: "ACCEPTED" as const, reason: "governed_evidence_admitted", bindingId: binding.id,
  policyVersion: "1.0.0", toolPolicyVersion: "1.0.0", legacyMasteryProjectionAllowed: false as const };

const FIRST = "2026-11-03T10:00:00.000Z";   // correct attempt; the item (due 11-09) is SCHEDULED -> no claim
const ON_TIME = "2026-11-10T10:00:00.000Z"; // exactly 7 days later; due 11-09, inside the 3-school-day grace

describe.skipIf(!admitted)("D-RET: the real masteryWriter claims atomically (native, pool-1)", () => {
  let db: PrismaClient, other: PrismaClient, probe: PrismaClient;
  let write: typeof import("@/lib/learning-state/masteryWriter").appendCanonicalMasteryUpdate;
  const p = `dretw-${Date.now().toString(36)}`;
  const school = `${p}-school`, cls = `${p}-class`, content = `${p}-content`, work = `${p}-work`, teacher = `${p}-teacher`;
  let n = 0;

  async function learner(tag: string) {
    const userId = `${p}-${tag}-user`, studentId = `${p}-${tag}-student`;
    await db.user.create({ data: { id: userId, email: `${userId}@synthetic.invalid`, role: "STUDENT", schoolId: school } });
    await db.student.create({ data: { id: studentId, userId } });
    // Founder REVISE 2026-11-15: the DB tenant guard requires the learner to be enrolled in the item's class (fixture only).
    await db.enrollment.create({ data: { id: `${studentId}-enr`, studentId, classId: cls } });
    return { userId, studentId };
  }
  async function dueItem(studentId: string, objectiveId: string, minDueDate: string, anchorAt: string) {
    n += 1;
    const id = `${p}-item-${n}`;
    await db.retentionScheduleItem.create({ data: {
      id, schoolId: school, studentId, classId: cls, scheduledWorkId: work, contentId: content, packageId: "pkg",
      packageVersion: "2.0.0", packageHash: "h".repeat(64), taskId: `task-${n}`, objectiveId, component: "RETENTION_REVIEW",
      required: true, policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7, anchorAt: new Date(anchorAt),
      minDueDate, firstDueOn: minDueDate,
    } });
    return id;
  }
  /** One real governed attempt (correct) for `who`, as the server-validated envelope the writer accepts. */
  function attempt(who: { userId: string; studentId: string }, key: string, occurredAt: string, objectiveId: string) {
    const governedEvidence = createGovernedEvidence({
      evidenceId: `${p}-ev-${key}`, idempotencyKey: `${p}-idem-${key}`, attemptId: `${p}-att-${key}`,
      tenantId: school, schoolId: school, learner: { studentId: who.studentId, studentUserId: who.userId },
      objective: { conceptId: binding.conceptId, objectiveId },
      activity: { activityId: item.id, activityVersion: item.version }, evidenceType: "DIAGNOSTIC", modality: "OFFLINE_PACKET", occurredAt,
      performance: { outcome: "CORRECT", score: 1, maxScore: 1, correct: true, selectedAnswerIndex: item.correctIndex, signals: [], payload: {} },
      provenance: { source: "OFFLINE", actorId: who.userId, actorRole: "STUDENT", runtime: "SYNC", recordedAt: occurredAt, clientEventId: `${p}-c-${key}`, syncBatchId: `${p}-s-${key}` },
      strength: { serverScored: true, humanVerified: false, assistanceUsed: false, retryCount: 0, hintCount: 0, independenceKey: `${p}-sess-${key}`, directness: "DIRECT", reliability: "VERIFIED", policyRef: "dret-native" },
      offline: { isOffline: true, syncIdentity: `${p}-s-${key}` }, curriculum: { ontologyReleaseId: release.id, ontologyReleaseIdentity: identity },
    });
    return { schoolId: school, studentId: who.studentId, studentUserId: who.userId, sessionId: `${p}-sess-${key}`, itemId: item.id,
      itemVersion: item.version, selectedAnswerIndex: item.correctIndex, occurredAt, admission, release, governedEvidence };
  }
  const evId = (out: { update: { event: unknown } }) => (out.update.event as { evidenceId: string }).evidenceId;
  const probeOf = (out: { update: { event: unknown } }) => (out.update.event as { retentionProbe: boolean }).retentionProbe;
  const itemRow = (id: string) => db.retentionScheduleItem.findUniqueOrThrow({ where: { id } });
  const events = (studentId: string) => db.learningEvent.findMany({ where: { studentId }, orderBy: { occurredAt: "asc" } });
  const storedProbe = (row: { metadata: unknown }) => (row.metadata as { canonicalEvent: { retentionProbe: boolean } }).canonicalEvent.retentionProbe;

  beforeAll(async () => {
    process.env.DRET_ENABLED = "true";
    ({ prisma: db } = await import("@/lib/db") as unknown as { prisma: PrismaClient });
    ({ appendCanonicalMasteryUpdate: write } = await import("@/lib/learning-state/masteryWriter"));
    other = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
    probe = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
    await db.school.create({ data: { id: school, name: "Synthetic D-RET writer", timezone: "Africa/Monrovia" } });
    await db.user.create({ data: { id: teacher, email: `${teacher}@synthetic.invalid`, role: "TEACHER", schoolId: school } });
    await db.class.create({ data: { id: cls, schoolId: school, name: "Synthetic G4", subject: "MATH", teacherId: teacher } });
    await db.curriculumContent.create({ data: { contentId: content, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", payload: {}, hash: `${p}-hash` } });
    await db.scheduledWork.create({ data: { id: work, contentId: content, classId: cls, scheduledDate: new Date("2026-10-19T00:00:00Z"), createdById: teacher } });
    const year = await db.academicYear.create({ data: { schoolId: school, yearLabel: `${p}-2026-27`, startDate: new Date("2026-09-07T00:00:00Z"), endDate: new Date("2027-07-02T00:00:00Z"), isActive: true } });
    await db.term.create({ data: { academicYearId: year.id, name: "Term 1", startDate: new Date("2026-09-07T00:00:00Z"), endDate: new Date("2026-12-18T00:00:00Z") } });
  }, 60_000);
  afterAll(async () => {
    delete process.env.DRET_ENABLED;
    await probe?.$disconnect(); await other?.$disconnect(); await db?.$disconnect();
  });

  it("ON_TIME: evidence + claim commit together with exactly one qualifying retentionProbe; a replay never claims again", async () => {
    const a = await learner("a");
    const due = await dueItem(a.studentId, "obj-a", "2026-11-09", "2026-11-02T10:00:00Z");
    const first = await write(attempt(a, "a1", FIRST, "obj-a"));
    expect(probeOf(first)).toBe(false);
    expect((await itemRow(due)).completedAt, "day-6-or-earlier evidence never claims").toBeNull();

    const second = await write(attempt(a, "a2", ON_TIME, "obj-a"));
    expect(second.duplicate).toBe(false);
    expect(probeOf(second)).toBe(true);
    expect(await itemRow(due)).toMatchObject({ completedEvidenceId: evId(second), timeliness: "ON_TIME", dueOnAtCompletion: "2026-11-09" });
    const rows = await events(a.studentId);
    expect(rows.map((r) => r.id)).toEqual([evId(first), evId(second)]);
    expect(rows.map(storedProbe), "the stored event carries the probe decided in the claim transaction").toEqual([false, true]);

    // Replay the identical attempt after a second due item for the objective appears: duplicate, nothing claimed.
    const spare = await dueItem(a.studentId, "obj-a", "2026-11-09", "2026-11-02T10:00:00Z");
    const replay = await write(attempt(a, "a2", ON_TIME, "obj-a"));
    expect(replay.duplicate).toBe(true);
    expect(evId(replay)).toBe(evId(second));
    expect((await itemRow(spare)).completedAt, "a replay never claims a second item").toBeNull();
    expect((await events(a.studentId)).filter(storedProbe)).toHaveLength(1);
    expect(await db.retentionScheduleItem.count({ where: { completedEvidenceId: evId(second) } })).toBe(1);
  });

  it("LATE (MISSED): the item is completed LATE and the evidence is written with retentionProbe false despite 7-day eligibility", async () => {
    const b = await learner("b");
    const missed = await dueItem(b.studentId, "obj-b", "2026-10-26", "2026-10-19T10:00:00Z");
    await write(attempt(b, "b1", FIRST, "obj-b-other"));   // prior success on the concept, another objective
    const late = await write(attempt(b, "b2", ON_TIME, "obj-b"));
    expect(await itemRow(missed)).toMatchObject({ completedEvidenceId: evId(late), timeliness: "LATE" });
    expect(probeOf(late)).toBe(false);
    expect(storedProbe((await events(b.studentId)).at(-1)!)).toBe(false);
  });

  it("ROLLBACK: the evidence insert fails after the claim -> the claim rolls back (item open, no event); a retry succeeds", async () => {
    const c = await learner("c");
    const due = await dueItem(c.studentId, "obj-c", "2026-11-09", "2026-11-02T10:00:00Z");
    await write(attempt(c, "c1", FIRST, "obj-c"));
    const target = `${p}-ev-c2`;
    // Test-only fault on this disposable database: refuse exactly this evidence row, AFTER the claim ran in the tx.
    await db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION t1_dret_refuse() RETURNS trigger AS $$ BEGIN
      IF NEW."id" = '${target}' THEN RAISE EXCEPTION 't1_dret_injected_insert_failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER t1_dret_refuse BEFORE INSERT ON "LearningEvent" FOR EACH ROW EXECUTE FUNCTION t1_dret_refuse()`);
    try {
      await expect(write(attempt(c, "c2", ON_TIME, "obj-c"))).rejects.toThrow(/t1_dret_injected_insert_failure/);
      expect(await itemRow(due)).toMatchObject({ completedAt: null, completedEvidenceId: null, timeliness: null });
      expect(await db.learningEvent.count({ where: { id: target } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS t1_dret_refuse ON "LearningEvent"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS t1_dret_refuse()`);
    }
    const retry = await write(attempt(c, "c2", ON_TIME, "obj-c"));
    expect(retry.duplicate).toBe(false);
    expect(await itemRow(due)).toMatchObject({ completedEvidenceId: target, timeliness: "ON_TIME" });
  });

  it("CONCURRENT DUPLICATE (P2002): another connection commits the same evidence first -> this claim rolls back, the persisted attempt wins", async () => {
    const d = await learner("d");
    await write(attempt(d, "d1", FIRST, "obj-d"));
    // Capture the exact canonical row the writer produces for d2 (no item exists yet -> NO_OPEN_ITEM), then remove it.
    const input = attempt(d, "d2", ON_TIME, "obj-d");
    await write(input);
    const { createdAt: _createdAt, ...row } = await db.learningEvent.findUniqueOrThrow({ where: { id: `${p}-ev-d2` } });
    await db.learningEvent.delete({ where: { id: row.id } });
    const due = await dueItem(d.studentId, "obj-d", "2026-11-09", "2026-11-02T10:00:00Z");

    let writer!: Promise<Awaited<ReturnType<typeof write>>>;
    await other.$transaction(async (tx) => {
      await tx.learningEvent.create({ data: row as never });           // uncommitted: invisible to the writer's read
      writer = write(input);                                           // reads nothing, claims, then blocks on the unique index
      const deadline = Date.now() + 4_000;
      for (;;) {
        const [{ waiting }] = await probe.$queryRawUnsafe<Array<{ waiting: bigint }>>(
          `SELECT count(*) AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`);
        if (Number(waiting) > 0) break;
        if (Date.now() > deadline) throw new Error("writer never blocked on the concurrent insert");
        await new Promise((r) => setTimeout(r, 50));
      }
    }, { timeout: 10_000 });                                           // commit -> the writer's insert fails with P2002
    const out = await writer;
    expect(out.duplicate).toBe(true);
    expect(evId(out)).toBe(row.id);
    expect(await itemRow(due), "the losing transaction's claim was rolled back").toMatchObject({ completedAt: null, completedEvidenceId: null });
    expect(await db.learningEvent.count({ where: { id: row.id } })).toBe(1);
  });

  it("POOL-1: two learners' writes through the single app connection at once both finish and both claim", async () => {
    const [e, f] = [await learner("e"), await learner("f")];
    const [ie, iF] = [await dueItem(e.studentId, "obj-e", "2026-11-09", "2026-11-02T10:00:00Z"), await dueItem(f.studentId, "obj-f", "2026-11-09", "2026-11-02T10:00:00Z")];
    await Promise.all([write(attempt(e, "e1", FIRST, "obj-e")), write(attempt(f, "f1", FIRST, "obj-f"))]);
    const [oe, of] = await Promise.all([write(attempt(e, "e2", ON_TIME, "obj-e")), write(attempt(f, "f2", ON_TIME, "obj-f"))]);
    expect([probeOf(oe), probeOf(of)]).toEqual([true, true]);
    expect((await itemRow(ie)).completedEvidenceId).toBe(evId(oe));
    expect((await itemRow(iF)).completedEvidenceId).toBe(evId(of));
  });
});
