/**
 * D-RET completion claim: native PostgreSQL races against the REAL claim (spec §4.3, FD-1 pool-1).
 * Same gate as excuse-race.int.test.ts: LL_DRET_DB_TEST=1, disposable loopback PostgreSQL, connection_limit=1.
 * Schema: db push + the migration's CHECKs and preserve-facts trigger. A second client (own connection) races the app
 * client, so outcomes are decided by PostgreSQL row locks. This replaces the excuse suite's stand-in completion.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_DRET_DB_TEST === "1" && ["postgres:", "postgresql:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && /(?:dret|test)/i.test(url.pathname) &&
    url.searchParams.get("connection_limit") === "1";
} catch { /* No disposable PostgreSQL target. */ }
if (process.env.LL_DRET_DB_TEST === "1" && !admitted) throw new Error("D-RET native requires disposable loopback PostgreSQL with connection_limit=1");

describe.skipIf(!admitted)("D-RET completion claim: native races (pool-1)", () => {
  let db: PrismaClient;
  let other: PrismaClient;
  let claim: typeof import("@/lib/retention/completionClaim").claimRetentionItem;
  let excuse: typeof import("@/lib/retention/excuse").excuseRetentionItem;
  const p = `dretc-${Date.now().toString(36)}`;
  const school = `${p}-school`, cls = `${p}-class`, content = `${p}-content`, work = `${p}-work`;
  const teacher = `${p}-teacher`, learnerUser = `${p}-learner`, student = `${p}-student`;
  const DUE_AT = new Date("2026-11-17T10:00:00Z");      // Tue: an item with minDueDate 2026-11-16 is DUE (ON_TIME)
  const LATE_AT = new Date("2026-11-24T10:00:00Z");     // past the 3-school-day grace of 11-16 -> MISSED (LATE)
  const EARLY_AT = new Date("2026-11-15T10:00:00Z");    // day 6: SCHEDULED
  let n = 0;
  async function newItem(objectiveId: string, minDueDate = "2026-11-16"): Promise<string> {
    n += 1;
    const id = `${p}-item-${n}`;
    await db.retentionScheduleItem.create({ data: {
      id, schoolId: school, studentId: student, classId: cls, scheduledWorkId: work, contentId: content, packageId: "pkg",
      packageVersion: "2.0.0", packageHash: "h".repeat(64), taskId: `task-${n}`, objectiveId, component: "RETENTION_REVIEW",
      required: true, policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7, anchorAt: new Date("2026-11-09T10:00:00Z"),
      minDueDate, firstDueOn: minDueDate,
    } });
    return id;
  }
  const claimOn = (client: PrismaClient, objectiveId: string, evidenceId: string, at: Date) =>
    client.$transaction(async (tx) => {
      // Fixture: the claimed evidence is a real LearningEvent of this learner/school (DB evidence guard, validator P1-b).
      await tx.learningEvent.createMany({ data: [{ id: evidenceId, eventType: "t1.fixture.evidence", schoolId: school, studentId: student }], skipDuplicates: true });
      return claim(tx as never, { schoolId: school, studentId: student, objectiveId, evidenceId, occurredAt: at }, at);
    }, { timeout: 20_000 });
  const row = (id: string) => db.retentionScheduleItem.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    ({ prisma: db } = await import("@/lib/db") as unknown as { prisma: PrismaClient });
    ({ claimRetentionItem: claim } = await import("@/lib/retention/completionClaim"));
    ({ excuseRetentionItem: excuse } = await import("@/lib/retention/excuse"));
    other = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
    await db.school.create({ data: { id: school, name: "Synthetic D-RET claim", timezone: "Africa/Monrovia" } });
    await db.user.createMany({ data: [
      { id: teacher, email: `${teacher}@synthetic.invalid`, role: "TEACHER", schoolId: school },
      { id: learnerUser, email: `${learnerUser}@synthetic.invalid`, role: "STUDENT", schoolId: school },
    ] });
    await db.student.create({ data: { id: student, userId: learnerUser } });
    await db.class.create({ data: { id: cls, schoolId: school, name: "Synthetic G4", subject: "MATH", teacherId: teacher } });
    // Founder REVISE 2026-11-15: the DB tenant guard requires the learner to be enrolled in the item's class (fixture only).
    await db.enrollment.create({ data: { id: `${p}-enr`, studentId: student, classId: cls } });
    await db.curriculumContent.create({ data: { contentId: content, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", payload: {}, hash: `${p}-hash` } });
    await db.scheduledWork.create({ data: { id: work, contentId: content, classId: cls, scheduledDate: new Date("2026-11-09T00:00:00Z"), createdById: teacher } });
    const year = await db.academicYear.create({ data: { schoolId: school, yearLabel: `${p}-2026-27`, startDate: new Date("2026-09-07T00:00:00Z"), endDate: new Date("2027-07-02T00:00:00Z"), isActive: true } });
    await db.term.create({ data: { academicYearId: year.id, name: "Term 1", startDate: new Date("2026-09-07T00:00:00Z"), endDate: new Date("2026-12-18T00:00:00Z") } });
  }, 60_000);
  afterAll(async () => { await other?.$disconnect(); await db?.$disconnect(); });

  it("real claim, real calendar: ON_TIME on the due day with frozen facts; SCHEDULED on day 6 is never claimed", async () => {
    const early = await newItem("obj-early");
    expect(await claimOn(db, "obj-early", `${p}-ev-early`, EARLY_AT)).toEqual({ claimed: false, reason: "NOT_DUE_YET" });
    expect((await row(early)).completedAt).toBeNull();
    const id = await newItem("obj-on-time");
    expect(await claimOn(db, "obj-on-time", `${p}-ev-ot`, DUE_AT)).toEqual({ claimed: true, itemId: id, timeliness: "ON_TIME", earnsProbe: true });
    expect(await row(id)).toMatchObject({ completedEvidenceId: `${p}-ev-ot`, dueOnAtCompletion: "2026-11-16", lastGraceDayAtCompletion: "2026-11-19", timeliness: "ON_TIME" });
  });

  it("MISSED is completed LATE with no probe", async () => {
    const id = await newItem("obj-late");
    expect(await claimOn(db, "obj-late", `${p}-ev-late`, LATE_AT)).toEqual({ claimed: true, itemId: id, timeliness: "LATE", earnsProbe: false });
  });

  it("RACE (replaces the stand-in): excuse vs the REAL claim started together -> exactly one wins, never both (x8)", async () => {
    for (let i = 0; i < 8; i += 1) {
      const objective = `obj-race-${i}`;
      const id = await newItem(objective);
      const [c, e] = await Promise.all([
        claimOn(other, objective, `${p}-ev-race-${i}`, DUE_AT),
        excuse(db, { id: teacher, role: "TEACHER", schoolId: school }, { itemId: id, reason: "ill" }, DUE_AT, { enabled: true }),
      ]);
      const r = await row(id);
      expect((r.excusedAt !== null) !== (r.completedAt !== null)).toBe(true);
      expect(r.completedAt !== null).toBe(c.claimed);
      expect(r.excusedAt !== null).toBe(e.ok);
      if (!c.claimed) expect(c).toEqual({ claimed: false, reason: "NO_OPEN_ITEM" });
      if (!e.ok) expect(e).toEqual({ ok: false, code: "ALREADY_COMPLETED" });
    }
  });

  it("RACE: two different evidence events for ONE due item -> exactly one claims it", async () => {
    const id = await newItem("obj-one");
    const [a, b] = await Promise.all([claimOn(db, "obj-one", `${p}-ev-a`, DUE_AT), claimOn(other, "obj-one", `${p}-ev-b`, DUE_AT)]);
    expect([a, b].filter((r) => r.claimed)).toHaveLength(1);
    expect([a, b].filter((r) => !r.claimed)).toEqual([{ claimed: false, reason: "NO_OPEN_ITEM" }]);
    expect([`${p}-ev-a`, `${p}-ev-b`]).toContain((await row(id)).completedEvidenceId);
  });

  it("RACE: two evidence events, two due items for the objective -> each claims a different item, none twice", async () => {
    const [x, y] = [await newItem("obj-two"), await newItem("obj-two")];
    const [a, b] = await Promise.all([claimOn(db, "obj-two", `${p}-ev-x`, DUE_AT), claimOn(other, "obj-two", `${p}-ev-y`, DUE_AT)]);
    expect(a.claimed && b.claimed).toBe(true);
    expect(new Set([(a as { itemId: string }).itemId, (b as { itemId: string }).itemId])).toEqual(new Set([x, y]));
  });

  it("the same evidence id can never complete two items (unique completedEvidenceId)", async () => {
    await newItem("obj-dup"); await newItem("obj-dup");
    expect(await claimOn(db, "obj-dup", `${p}-ev-dup`, DUE_AT)).toMatchObject({ claimed: true });
    await expect(claimOn(db, "obj-dup", `${p}-ev-dup`, DUE_AT)).rejects.toThrow();
    expect(await db.retentionScheduleItem.count({ where: { completedEvidenceId: `${p}-ev-dup` } })).toBe(1);
  });

  it("POOL-1: two claims through the single app connection at once both finish (no self-deadlock)", async () => {
    await newItem("obj-p1"); await newItem("obj-p2");
    const [a, b] = await Promise.all([claimOn(db, "obj-p1", `${p}-ev-p1`, DUE_AT), claimOn(db, "obj-p2", `${p}-ev-p2`, DUE_AT)]);
    expect(a.claimed && b.claimed).toBe(true);
  });

  it("keeps enrollment until claim commit and refuses a claim after transfer", async () => {
    const objectiveId = p + "-transfer";
    const evidenceId = p + "-transfer-event";
    const first = await newItem(objectiveId);
    const key = { studentId: student, classId: cls };
    await db.$transaction(async (tx) => {
      await tx.learningEvent.create({ data: { id: evidenceId, eventType: "t1.fixture.evidence", schoolId: school, studentId: student } });
      expect(await claim(tx as never, { schoolId: school, studentId: student, objectiveId, evidenceId, occurredAt: DUE_AT }, DUE_AT))
        .toMatchObject({ claimed: true, itemId: first });
      // The second connection attempts a real transfer before the first commits.
      await expect(other.$transaction(async (peer) => {
        await peer.$executeRawUnsafe("SET LOCAL lock_timeout = '500ms'");
        await peer.$executeRaw`DELETE FROM "Enrollment" WHERE "studentId" = ${student} AND "classId" = ${cls}`;
      })).rejects.toMatchObject({ code: "P2010", meta: { code: "55P03" } });
    }, { timeout: 20_000 });
    const next = await newItem(objectiveId);
    await other.enrollment.delete({ where: { studentId_classId: key } });
    try {
      expect(await claimOn(db, objectiveId, p + "-after-transfer", DUE_AT)).toEqual({ claimed: false, reason: "NO_OPEN_ITEM" });
      expect((await row(first)).completedEvidenceId).toBe(evidenceId);
      expect((await row(next)).completedAt).toBeNull();
    } finally {
      await other.enrollment.create({ data: { ...key, id: p + "-enr" } });
    }
  });

  it("DB trigger: frozen completion facts cannot be rewritten (a closure added later never flips LATE <-> ON_TIME)", async () => {
    const id = await newItem("obj-frozen");
    await claimOn(db, "obj-frozen", `${p}-ev-frozen`, DUE_AT);
    await expect(db.retentionScheduleItem.update({ where: { id }, data: { timeliness: "LATE" } })).rejects.toThrow();
    await expect(db.retentionScheduleItem.update({ where: { id }, data: { dueOnAtCompletion: "2026-11-17" } })).rejects.toThrow();
    expect(await row(id)).toMatchObject({ timeliness: "ON_TIME", dueOnAtCompletion: "2026-11-16" });
  });
});
