/**
 * Atlas gate-3 R3 return (2026-11-16), native PostgreSQL:
 *  P1  "stay as history" at the WRITE boundary: an open record of a learner who left the class can be neither excused
 *      (app write path and direct SQL) nor completed (direct SQL); the app returns LEARNER_LEFT_CLASS with no audit.
 *  P2  closure correction/removal race: two corrections of one closure on two connections -> exactly one wins; the loser
 *      gets NOT_FOUND/CONFLICT, writes no removal audit and no replacement; removing a missing closure is NOT_FOUND.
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

describe.skipIf(!admitted)("D-RET history at the write boundary + closure race (native)", () => {
  let db: PrismaClient, other: PrismaClient;
  let excuse: typeof import("@/lib/retention/excuse").excuseRetentionItem;
  let closures: typeof import("@/lib/retention/closures");
  const p = `hc-${Date.now().toString(36)}`;
  const school = `${p}-s`, teacher = `${p}-t`, admin = `${p}-a`, user = `${p}-u`, student = `${p}-st`, cls = `${p}-c`, work = `${p}-w`, content = `${p}-content`;
  const NOW = new Date("2026-11-18T10:00:00Z");
  let n = 0;
  const newItem = async () => {
    n += 1;
    await db.retentionScheduleItem.create({ data: { id: `${p}-i${n}`, schoolId: school, studentId: student, classId: cls, scheduledWorkId: work, contentId: content,
      packageId: "pkg", packageVersion: "2.0.0", packageHash: "d".repeat(64), taskId: `t${n}`, objectiveId: "obj", component: "RETENTION_REVIEW", required: true,
      policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7, anchorAt: new Date("2026-11-09T10:00:00Z"), minDueDate: "2026-11-16", firstDueOn: "2026-11-16" } });
    return `${p}-i${n}`;
  };
  const sqlState = async (stmt: string) => db.$executeRawUnsafe(stmt).then(() => "OK", (e: { meta?: { code?: string } }) => e.meta?.code ?? "ERR");

  beforeAll(async () => {
    ({ prisma: db } = await import("@/lib/db") as unknown as { prisma: PrismaClient });
    other = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
    ({ excuseRetentionItem: excuse } = await import("@/lib/retention/excuse"));
    closures = await import("@/lib/retention/closures");
    await db.school.create({ data: { id: school, name: school, timezone: "Africa/Monrovia" } });
    await db.user.createMany({ data: [{ id: teacher, email: `${teacher}@synthetic.invalid`, role: "TEACHER", schoolId: school },
      { id: admin, email: `${admin}@synthetic.invalid`, role: "ADMIN", schoolId: school },
      { id: user, email: `${user}@synthetic.invalid`, role: "STUDENT", schoolId: school }] });
    await db.student.create({ data: { id: student, userId: user, currentGrade: 4 } });
    await db.class.create({ data: { id: cls, schoolId: school, name: "c", subject: "MATH", teacherId: teacher } });
    await db.enrollment.create({ data: { id: `${p}-e`, studentId: student, classId: cls } });
    await db.curriculumContent.create({ data: { contentId: content, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", payload: {}, hash: null } });
    await db.scheduledWork.create({ data: { id: work, contentId: content, classId: cls, scheduledDate: new Date("2026-11-09T00:00:00Z"), createdById: teacher } });
  }, 60_000);
  afterAll(async () => { await other?.$disconnect(); await db?.$disconnect(); });

  it("P1: a departed learner's open record cannot be excused (app path: LEARNER_LEFT_CLASS, no write, no audit)", async () => {
    const id = await newItem();
    await db.enrollment.delete({ where: { id: `${p}-e` } });
    try {
      const out = await excuse(db, { id: teacher, role: "TEACHER", schoolId: school }, { itemId: id, reason: "left" }, NOW, { enabled: true });
      expect(out).toEqual({ ok: false, code: "LEARNER_LEFT_CLASS" });
      expect(await db.retentionScheduleItem.findUniqueOrThrow({ where: { id } })).toMatchObject({ excusedAt: null, completedAt: null });
      expect(await db.auditLog.count({ where: { action: "retention.item.excused", resourceId: id } })).toBe(0);
      // the database refuses the same transitions from a direct write, too
      expect(await sqlState(`UPDATE "RetentionScheduleItem" SET "excusedAt"=now(),"excusedById"='${teacher}',"excuseReason"='x' WHERE id='${id}'`), "direct excuse").toBe("23514");
      await db.learningEvent.create({ data: { id: `${p}-ev`, eventType: "t1.fixture.evidence", schoolId: school, studentId: student } });
      expect(await sqlState(`UPDATE "RetentionScheduleItem" SET "completedAt"=now(),"completedEvidenceId"='${p}-ev',"dueOnAtCompletion"='2026-11-16',"lastGraceDayAtCompletion"='2026-11-19',timeliness='ON_TIME' WHERE id='${id}'`), "direct completion").toBe("23514");
    } finally {
      await db.enrollment.create({ data: { id: `${p}-e`, studentId: student, classId: cls } });
    }
  });

  it("P2: two corrections of one closure at once -> exactly one wins; no false removal audit, one replacement", async () => {
    const created = await closures.createSchoolClosure(db, { id: admin, role: "ADMIN", schoolId: school }, { date: "2026-11-25", reason: "holiday" });
    if (!created.ok) throw new Error("setup");
    const viewer = { id: admin, role: "ADMIN", schoolId: school };
    const [a, b] = await Promise.all([
      closures.correctSchoolClosure(db, viewer, { closureId: created.closureId, date: "2026-11-26", reason: "moved A" }),
      closures.correctSchoolClosure(other, viewer, { closureId: created.closureId, date: "2026-11-27", reason: "moved B" }),
    ]);
    expect([a, b].filter((r) => r.ok)).toHaveLength(1);
    expect([a, b].filter((r) => !r.ok).map((r) => (r as { code: string }).code)[0]).toMatch(/^(NOT_FOUND|CONFLICT)$/);
    expect(await db.schoolClosure.count({ where: { schoolId: school, date: { in: ["2026-11-25", "2026-11-26", "2026-11-27"] } } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "retention.closure.removed", resourceId: created.closureId } })).toBe(1);
  });

  it("P2: removing a closure that is already gone is NOT_FOUND with no audit", async () => {
    const out = await closures.removeSchoolClosure(db, { id: admin, role: "ADMIN", schoolId: school }, { closureId: `${p}-missing`, reason: "x" });
    expect(out).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await db.auditLog.count({ where: { action: "retention.closure.removed", resourceId: `${p}-missing` } })).toBe(0);
  });
});
