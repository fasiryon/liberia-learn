/**
 * D-RET excuse write: native PostgreSQL races (spec §4.3, FD-1 pool-1 founder rule).
 * CoS conventions: LL_DRET_DB_TEST=1, disposable loopback PostgreSQL, database name matching dret/test,
 * connection_limit=1 on the app client. Schema: `prisma db push` + the migration's CHECKs and preserve-facts trigger.
 *
 * The app writes through @/lib/db (pool-1). The competing writer is a SECOND client (its own single connection), so the
 * race is decided by PostgreSQL row locks, not by the app pool. Its "completion" locks the item FOR UPDATE and writes the
 * completion facts the DB CHECKs require; it stands in for the masteryWriter completion claim (next D-RET step), where
 * this race must be re-run unchanged against the real claim.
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

describe.skipIf(!admitted)("D-RET excuse write: native races (pool-1)", () => {
  let db: PrismaClient;
  let other: PrismaClient;
  let excuse: typeof import("@/lib/retention/excuse").excuseRetentionItem;
  const p = `dret-${Date.now().toString(36)}`;
  const school = `${p}-school`, otherSchool = `${p}-school2`, cls = `${p}-class`, content = `${p}-content`, work = `${p}-work`;
  const teacherA = `${p}-teacher-a`, teacherB = `${p}-teacher-b`, admin = `${p}-admin`, learnerUser = `${p}-learner`, student = `${p}-student`;
  const NOW = new Date("2026-11-18T10:00:00Z");
  const viewer = (id: string, role: string, schoolId = school) => ({ id, role, schoolId });
  let n = 0;
  async function newItem(): Promise<string> {
    n += 1;
    const id = `${p}-item-${n}`;
    await db.retentionScheduleItem.create({ data: {
      id, schoolId: school, studentId: student, classId: cls, scheduledWorkId: work, contentId: content, packageId: "pkg",
      packageVersion: "2.0.0", packageHash: "h".repeat(64), taskId: `task-${n}`, objectiveId: "obj-A", component: "RETENTION_REVIEW",
      required: true, policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7, anchorAt: new Date("2026-11-09T10:00:00Z"),
      minDueDate: "2026-11-16", firstDueOn: "2026-11-16",
    } });
    return id;
  }
  /** The competing completion: lock the row, hold it, write the frozen completion facts if still open. */
  async function completeOnOtherConnection(itemId: string, holdMs: number): Promise<"COMPLETED" | "NOT_OPEN"> {
    return other.$transaction(async (tx) => {
      const row = (await tx.$queryRaw<Array<{ completedAt: Date | null; excusedAt: Date | null }>>`
        SELECT "completedAt", "excusedAt" FROM "RetentionScheduleItem" WHERE "id" = ${itemId} FOR UPDATE`)[0];
      if (holdMs > 0) await tx.$executeRaw`SELECT pg_sleep(${holdMs / 1000})`;
      if (!row || row.completedAt || row.excusedAt) return "NOT_OPEN";
      await tx.learningEvent.createMany({ data: [{ id: `${itemId}-evidence`, eventType: "t1.fixture.evidence", schoolId: school, studentId: student }], skipDuplicates: true }); // fixture evidence (validator P1-b)
      await tx.retentionScheduleItem.update({ where: { id: itemId }, data: {
        completedAt: NOW, completedEvidenceId: `${itemId}-evidence`, dueOnAtCompletion: "2026-11-16",
        lastGraceDayAtCompletion: "2026-11-19", timeliness: "ON_TIME",
      } });
      return "COMPLETED";
    }, { timeout: 20_000 });
  }
  const state = (id: string) => db.retentionScheduleItem.findUniqueOrThrow({ where: { id }, select: { completedAt: true, excusedAt: true, excusedById: true, excuseReason: true } });
  const audits = (id: string) => db.auditLog.count({ where: { action: "retention.item.excused", resourceId: id } });

  beforeAll(async () => {
    ({ prisma: db } = await import("@/lib/db") as unknown as { prisma: PrismaClient });
    ({ excuseRetentionItem: excuse } = await import("@/lib/retention/excuse"));
    other = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
    await db.school.createMany({ data: [{ id: school, name: "Synthetic D-RET" }, { id: otherSchool, name: "Synthetic other" }] });
    await db.user.createMany({ data: [
      { id: teacherA, email: `${teacherA}@synthetic.invalid`, role: "TEACHER", schoolId: school },
      { id: teacherB, email: `${teacherB}@synthetic.invalid`, role: "TEACHER", schoolId: school },
      { id: admin, email: `${admin}@synthetic.invalid`, role: "ADMIN", schoolId: school },
      { id: learnerUser, email: `${learnerUser}@synthetic.invalid`, role: "STUDENT", schoolId: school },
    ] });
    await db.student.create({ data: { id: student, userId: learnerUser } });
    await db.class.create({ data: { id: cls, schoolId: school, name: "Synthetic G4", subject: "MATH", teacherId: teacherA } });
    // Founder REVISE 2026-11-15: the DB tenant guard requires the learner to be enrolled in the item's class (fixture only).
    await db.enrollment.create({ data: { id: `${p}-enr`, studentId: student, classId: cls } });
    await db.curriculumContent.create({ data: { contentId: content, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", payload: {}, hash: `${p}-hash` } });
    await db.scheduledWork.create({ data: { id: work, contentId: content, classId: cls, scheduledDate: new Date("2026-11-09T00:00:00Z"), createdById: teacherA } });
  }, 60_000);

  afterAll(async () => {
    await other?.$disconnect();
    await db?.$disconnect();
  });

  it("schema guard: the migration's CHECK and trigger are present (db push alone does not create them)", async () => {
    const checks = await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*)::bigint AS n FROM pg_constraint WHERE conname = 'RetentionScheduleItem_done_or_excused_chk'`;
    const trig = await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*)::bigint AS n FROM pg_trigger WHERE tgname = 'RetentionScheduleItem_preserve_facts'`;
    expect(Number(checks[0].n)).toBe(1);
    expect(Number(trig[0].n)).toBe(1);
  });

  it("the class teacher excuses an open item: facts written once and one audit row, in one transaction", async () => {
    const id = await newItem();
    expect(await excuse(db, viewer(teacherA, "TEACHER"), { itemId: id, reason: "Learner was ill" }, NOW, { enabled: true })).toMatchObject({ ok: true });
    expect(await state(id)).toMatchObject({ completedAt: null, excusedById: teacherA, excuseReason: "Learner was ill" });
    expect(await audits(id)).toBe(1);
  });

  it("another teacher of the school and another school's admin are refused with no write and no audit", async () => {
    const id = await newItem();
    expect(await excuse(db, viewer(teacherB, "TEACHER"), { itemId: id, reason: "x" }, NOW, { enabled: true })).toEqual({ ok: false, code: "FORBIDDEN" });
    await db.user.create({ data: { id: `${p}-admin2`, email: `${p}-admin2@synthetic.invalid`, role: "ADMIN", schoolId: otherSchool } });
    expect(await excuse(db, viewer(`${p}-admin2`, "ADMIN", otherSchool), { itemId: id, reason: "x" }, NOW, { enabled: true })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await state(id)).toMatchObject({ excusedAt: null, completedAt: null });
    expect(await audits(id)).toBe(0);
  });

  it("RACE: a completion holding the row commits first -> the excuse waits, sees it, and is ALREADY_COMPLETED", async () => {
    const id = await newItem();
    const completion = completeOnOtherConnection(id, 1500);
    await new Promise((r) => setTimeout(r, 300)); // the completion now holds the row lock
    const [c, e] = await Promise.all([completion, excuse(db, viewer(teacherA, "TEACHER"), { itemId: id, reason: "ill" }, NOW, { enabled: true })]);
    expect(c).toBe("COMPLETED");
    expect(e).toEqual({ ok: false, code: "ALREADY_COMPLETED" });
    expect(await state(id)).toMatchObject({ excusedAt: null });
    expect((await state(id)).completedAt).not.toBeNull();
    expect(await audits(id)).toBe(0);
  });

  it("RACE: an excuse and a completion started together -> exactly one wins, never both (x8)", async () => {
    for (let i = 0; i < 8; i += 1) {
      const id = await newItem();
      const [c, e] = await Promise.all([
        completeOnOtherConnection(id, 0),
        excuse(db, viewer(teacherA, "TEACHER"), { itemId: id, reason: "ill" }, NOW, { enabled: true }),
      ]);
      const s = await state(id);
      const excused = s.excusedAt !== null, completed = s.completedAt !== null;
      expect(excused !== completed).toBe(true);
      expect(excused).toBe(e.ok === true);
      expect(completed).toBe(c === "COMPLETED");
      expect(await audits(id)).toBe(excused ? 1 : 0);
    }
  });

  it("RACE: two authorized excusers at once (class teacher + school admin) -> exactly one excuse and one audit", async () => {
    const id = await newItem();
    const results = await Promise.all([
      excuse(db, viewer(teacherA, "TEACHER"), { itemId: id, reason: "teacher reason" }, NOW, { enabled: true }),
      excuse(other, viewer(admin, "ADMIN"), { itemId: id, reason: "admin reason" }, NOW, { enabled: true }),
    ]);
    expect(results.filter((r) => r.ok).length).toBe(1);
    expect(results.filter((r) => !r.ok).map((r) => (r as { code: string }).code)).toEqual(["ALREADY_EXCUSED"]);
    expect(await audits(id)).toBe(1);
  });

  it("REVOCATION in flight: a role change holding the account row commits first -> the excuse waits and is FORBIDDEN", async () => {
    const id = await newItem();
    const revoker = `${p}-teacher-r`;
    await db.user.create({ data: { id: revoker, email: `${revoker}@synthetic.invalid`, role: "TEACHER", schoolId: school } });
    await db.class.update({ where: { id: cls }, data: { teacherId: revoker } });
    try {
      const revoke = other.$transaction(async (tx) => {
        await tx.$executeRaw`UPDATE "User" SET "role" = 'STUDENT' WHERE "id" = ${revoker}`;
        await tx.$executeRaw`SELECT pg_sleep(1.5)`;
      }, { timeout: 20_000 });
      await new Promise((r) => setTimeout(r, 300));
      const [, e] = await Promise.all([revoke, excuse(db, viewer(revoker, "TEACHER"), { itemId: id, reason: "ill" }, NOW, { enabled: true })]);
      expect(e).toEqual({ ok: false, code: "FORBIDDEN" });
      expect(await state(id)).toMatchObject({ excusedAt: null });
      expect(await audits(id)).toBe(0);
    } finally {
      await db.class.update({ where: { id: cls }, data: { teacherId: teacherA } });
    }
  });

  it("POOL-1: two excuses through the single app connection at once both complete (no self-deadlock)", async () => {
    const [a, b] = [await newItem(), await newItem()];
    const results = await Promise.all([
      excuse(db, viewer(teacherA, "TEACHER"), { itemId: a, reason: "one" }, NOW, { enabled: true }),
      excuse(db, viewer(admin, "ADMIN"), { itemId: b, reason: "two" }, NOW, { enabled: true }),
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it("DB trigger: a recorded excuse can never be rewritten or flipped to completed", async () => {
    const id = await newItem();
    await excuse(db, viewer(teacherA, "TEACHER"), { itemId: id, reason: "original" }, NOW, { enabled: true });
    await expect(db.retentionScheduleItem.update({ where: { id }, data: { excuseReason: "rewritten" } })).rejects.toThrow();
    await db.learningEvent.createMany({ data: [{ id: `${id}-ev`, eventType: "t1.fixture.evidence", schoolId: school, studentId: student }], skipDuplicates: true }); // real evidence: the refusal is the excuse, not the evidence
    await expect(db.retentionScheduleItem.update({ where: { id }, data: {
      completedAt: NOW, completedEvidenceId: `${id}-ev`, dueOnAtCompletion: "2026-11-16", lastGraceDayAtCompletion: "2026-11-19", timeliness: "ON_TIME",
    } })).rejects.toThrow();
    expect(await state(id)).toMatchObject({ excuseReason: "original", completedAt: null });
  });
});
