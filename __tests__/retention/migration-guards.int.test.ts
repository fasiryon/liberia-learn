/**
 * Founder gate-3 REVISE (2026-11-15): the D-RET migration's database guards, proven in native PostgreSQL (pool-1).
 * Rows are written with raw SQL (not the app) so the DATABASE is what refuses. Expected SQLSTATE: 23514 check/trigger,
 * 23503 FK. Same gate as the other native D-RET suites.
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

describe.skipIf(!admitted)("D-RET migration guards (native)", () => {
  let db: PrismaClient;
  const p = `mg-${Date.now().toString(36)}`;
  const A = { school: `${p}-sA`, teacher: `${p}-tA`, admin: `${p}-aA`, user: `${p}-uA`, student: `${p}-stA`, cls: `${p}-cA`, work: `${p}-wA` };
  const B = { school: `${p}-sB`, teacher: `${p}-tB`, admin: `${p}-aB`, user: `${p}-uB`, student: `${p}-stB`, cls: `${p}-cB`, work: `${p}-wB` };
  const A2 = { cls: `${p}-cA2`, work: `${p}-wA2`, user: `${p}-uA2`, student: `${p}-stA2` }; // same school, other class
  let n = 0;

  /** SQLSTATE of a refused raw statement (Prisma P2010 carries it in meta.code), or "OK". */
  async function state(stmt: string): Promise<string> {
    try { await db.$executeRawUnsafe(stmt); return "OK"; } catch (e: unknown) {
      const err = e as { meta?: { code?: string }; message?: string };
      return err.meta?.code ?? /SQLSTATE[: ]+(\w{5})|code: "?(\w{5})/.exec(err.message ?? "")?.slice(1).find(Boolean) ?? `ERR:${(err.message ?? "").slice(0, 120)}`;
    }
  }
  const q = (v: string | null) => (v === null ? "NULL" : `'${v.replace(/'/g, "''")}'`);
  function insertItem(o: { school?: string; student?: string; cls?: string; work?: string; min?: string; first?: string | null; id?: string } = {}) {
    n += 1;
    const id = o.id ?? `${p}-item-${n}`;
    return { id, sql: `INSERT INTO "RetentionScheduleItem"(id,"schoolId","studentId","classId","scheduledWorkId","contentId","packageId","packageVersion","packageHash","taskId","objectiveId",component,required,"policyId","delayDays","anchorAt","minDueDate","firstDueOn")
      VALUES (${q(id)},${q(o.school ?? A.school)},${q(o.student ?? A.student)},${q(o.cls ?? A.cls)},${q(o.work ?? A.work)},'c','pkg','2.0.0','${"a".repeat(64)}',${q(`task-${n}`)},'obj',
      'RETENTION_REVIEW',true,'liberialearn-retention-schedule/1.0.0',7,'2026-11-02 10:00',${q(o.min ?? "2026-11-09")},${q(o.first === undefined ? "2026-11-09" : o.first)})` };
  }
  type Audit = { userId: string; schoolId: string; action: string; resourceId: string };
  const withBasis = async (basis: string, stmt: string, audit?: Audit) => db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SELECT set_config('liberialearn.retention_delete_basis', '${basis}', true)`);
    if (audit) await tx.auditLog.create({ data: { ...audit, resourceType: "t1.fixture" } });
    return tx.$executeRawUnsafe(stmt);
  });

  beforeAll(async () => {
    ({ prisma: db } = await import("@/lib/db") as unknown as { prisma: PrismaClient });
    for (const s of [A, B]) {
      await db.school.create({ data: { id: s.school, name: s.school, timezone: "Africa/Monrovia" } });
      await db.user.createMany({ data: [
        { id: s.teacher, email: `${s.teacher}@synthetic.invalid`, role: "TEACHER", schoolId: s.school },
        { id: s.admin, email: `${s.admin}@synthetic.invalid`, role: "ADMIN", schoolId: s.school },
        { id: s.user, email: `${s.user}@synthetic.invalid`, role: "STUDENT", schoolId: s.school },
      ] });
      await db.student.create({ data: { id: s.student, userId: s.user, currentGrade: 4 } });
      await db.class.create({ data: { id: s.cls, schoolId: s.school, name: s.cls, subject: "MATH", teacherId: s.teacher } });
      await db.enrollment.create({ data: { id: `${s.student}-enr`, studentId: s.student, classId: s.cls } });
      await db.curriculumContent.create({ data: { contentId: `${s.school}-content`, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", payload: {}, hash: null } });
      await db.scheduledWork.create({ data: { id: s.work, contentId: `${s.school}-content`, classId: s.cls, scheduledDate: new Date("2026-11-02T00:00:00Z"), createdById: s.teacher } });
    }
    await db.user.create({ data: { id: A2.user, email: `${A2.user}@synthetic.invalid`, role: "STUDENT", schoolId: A.school } });
    await db.student.create({ data: { id: A2.student, userId: A2.user, currentGrade: 4 } });
    await db.class.create({ data: { id: A2.cls, schoolId: A.school, name: A2.cls, subject: "MATH", teacherId: A.teacher } });
    await db.enrollment.create({ data: { id: `${A2.student}-enr`, studentId: A2.student, classId: A2.cls } });
    await db.scheduledWork.create({ data: { id: A2.work, contentId: `${A.school}-content`, classId: A2.cls, scheduledDate: new Date("2026-11-02T00:00:00Z"), createdById: A.teacher } });
  }, 60_000);
  afterAll(async () => { await db?.$disconnect(); });

  it("a consistent item is accepted", async () => {
    expect(await state(insertItem().sql)).toBe("OK");
  });

  it("3. tenant guard: every related identity must belong to the item's school (and the class)", async () => {
    expect(await state(insertItem({ cls: B.cls, work: B.work }).sql), "class of another school").toBe("23514");
    expect(await state(insertItem({ work: A2.work }).sql), "scheduled work of another class").toBe("23514");
    expect(await state(insertItem({ student: B.student }).sql), "student of another school").toBe("23514");
    expect(await state(insertItem({ student: A2.student }).sql), "same-school student not enrolled in the class").toBe("23514");
    expect(await state(insertItem({ school: B.school }).sql), "item school differs from its class").toBe("23514");
  });

  it("1. pending, completed and excused items can never be reassigned to another student, school, class or scheduled work", async () => {
    const pending = insertItem(); await db.$executeRawUnsafe(pending.sql);
    const done = insertItem(); await db.$executeRawUnsafe(done.sql);
    await db.learningEvent.create({ data: { id: `${p}-ev`, eventType: "t1.fixture.evidence", schoolId: A.school, studentId: A.student } });
    await db.$executeRawUnsafe(`UPDATE "RetentionScheduleItem" SET "completedAt"='2026-11-10 10:00',"completedEvidenceId"='${p}-ev',"dueOnAtCompletion"='2026-11-10',"lastGraceDayAtCompletion"='2026-11-13',timeliness='ON_TIME' WHERE id='${done.id}'`);
    const excused = insertItem(); await db.$executeRawUnsafe(excused.sql);
    await db.$executeRawUnsafe(`UPDATE "RetentionScheduleItem" SET "excusedAt"='2026-11-10 10:00',"excusedById"='${A.teacher}',"excuseReason"='ill' WHERE id='${excused.id}'`);
    for (const id of [pending.id, done.id, excused.id]) {
      for (const [field, value] of [["studentId", A2.student], ["schoolId", B.school], ["classId", A2.cls], ["scheduledWorkId", A2.work]] as const) {
        expect(await state(`UPDATE "RetentionScheduleItem" SET "${field}"='${value}' WHERE id='${id}'`), `${id} ${field}`).toBe("23514");
      }
    }
  });

  it("3. an excuse can only be attributed to a user of the same school", async () => {
    const it1 = insertItem(); await db.$executeRawUnsafe(it1.sql);
    expect(await state(`UPDATE "RetentionScheduleItem" SET "excusedAt"=now(),"excusedById"='${B.teacher}',"excuseReason"='ill' WHERE id='${it1.id}'`)).toBe("23514");
  });

  it("6. calendar dates must be real dates on every stored date column", async () => {
    expect(await state(insertItem({ min: "2026-02-30" }).sql)).toBe("23514");
    expect(await state(insertItem({ min: "2026-13-01" }).sql)).toBe("23514");
    expect(await state(insertItem({ first: "2026-11-31" }).sql)).toBe("23514");
    expect(await state(`INSERT INTO "SchoolClosure"(id,"schoolId",date,reason) VALUES ('${p}-cl-bad','${A.school}','2026-02-29','x')`)).toBe("23514");
    expect(await state(`INSERT INTO "SchoolClosure"(id,"schoolId",date,reason) VALUES ('${p}-cl-leap','${A.school}','2028-02-29','leap day is real')`)).toBe("OK");
  });

  it("4. closures: immutable once written; the creator must be of the same school", async () => {
    expect(await state(`INSERT INTO "SchoolClosure"(id,"schoolId",date,reason,"createdById") VALUES ('${p}-cl-1','${A.school}','2026-11-11','holiday','${A.admin}')`)).toBe("OK");
    for (const set of [`date='2026-11-12'`, `"schoolId"='${B.school}'`, `reason='changed'`, `"createdById"=NULL`]) {
      expect(await state(`UPDATE "SchoolClosure" SET ${set} WHERE id='${p}-cl-1'`), set).toBe("23514");
    }
    expect(await state(`INSERT INTO "SchoolClosure"(id,"schoolId",date,reason,"createdById") VALUES ('${p}-cl-2','${A.school}','2026-11-12','x','${B.admin}')`)).toBe("23514");
  });

  it("5. deleting an item or a closure needs an explicit basis; with one it succeeds", async () => {
    const it1 = insertItem(); await db.$executeRawUnsafe(it1.sql);
    expect(await state(`DELETE FROM "RetentionScheduleItem" WHERE id='${it1.id}'`), "no basis").toBe("23514");
    await expect(withBasis("SOMETHING_ELSE", `DELETE FROM "RetentionScheduleItem" WHERE id='${it1.id}'`)).rejects.toThrow();
    // founder gate-3 R2: the setting alone no longer suffices; the same transaction must carry an authorized audit row
    await expect(withBasis("LAWFUL_ERASURE", `DELETE FROM "RetentionScheduleItem" WHERE id='${it1.id}'`)).rejects.toThrow();
    expect(await withBasis("LAWFUL_ERASURE", `DELETE FROM "RetentionScheduleItem" WHERE id='${it1.id}'`,
      { userId: A.admin, schoolId: A.school, action: "retention.learner_data.erased", resourceId: A.student })).toBe(1);
    expect(await state(`DELETE FROM "SchoolClosure" WHERE id='${p}-cl-1'`), "closure without basis").toBe("23514");
    expect(await withBasis("CLOSURE_CORRECTION", `DELETE FROM "SchoolClosure" WHERE id='${p}-cl-1'`,
      { userId: A.admin, schoolId: A.school, action: "retention.closure.removed", resourceId: `${p}-cl-1` })).toBe(1);
    // the basis is transaction-local: it does not leak to the next statement on the same (pool-1) connection
    const it2 = insertItem(); await db.$executeRawUnsafe(it2.sql);
    expect(await state(`DELETE FROM "RetentionScheduleItem" WHERE id='${it2.id}'`)).toBe("23514");
  });

  it("allows ordinary class and scheduled lesson edits even with a linked review", async () => {
    const item = insertItem();
    await db.$executeRawUnsafe(item.sql);
    // Include the unchanged parent keys so both UPDATE OF triggers actually run.
    const cls = await db.class.update({ where: { id: A.cls }, data: { name: "Renamed", schoolId: A.school } });
    const scheduledDate = new Date("2026-11-03T00:00:00Z");
    const work = await db.scheduledWork.update({ where: { id: A.work }, data: { scheduledDate, classId: A.cls } });
    expect(cls.name).toBe("Renamed");
    expect(work.scheduledDate).toEqual(scheduledDate);
    expect(await db.retentionScheduleItem.findUniqueOrThrow({ where: { id: item.id } }))
      .toMatchObject({ schoolId: A.school, classId: A.cls, scheduledWorkId: A.work });
  });

  it("1. a parent id change cannot cascade into a frozen identity (FK ON UPDATE RESTRICT)", async () => {
    const err = await db.$executeRawUnsafe(`UPDATE "Class" SET id='${p}-renamed' WHERE id='${A.cls}'`).then(() => null, (e: Error) => e);
    expect(err, "the rename must be refused").not.toBeNull();
    // Refused by a D-RET protection, not another table's: the D-RET FK (ON UPDATE RESTRICT) or, since founder gate-3 R2,
    // the re-parent guard, which fires first when the existing ScheduledWork FK cascades the new class id.
    expect(String(err?.message), "refused by a D-RET protection").toMatch(/RetentionScheduleItem_classId_fkey|retention_work_reparent_refused|retention_class_reparent_refused/);
  });

  it("validator P1-a: TRUNCATE can never bypass the delete basis (direct or cascaded from School)", async () => {
    expect(await state(`TRUNCATE "RetentionScheduleItem"`)).toBe("23514");
    expect(await state(`TRUNCATE "SchoolClosure"`)).toBe("23514");
    // On the canonical schema the content-bundle trigger can reject the cascade first.
    // Require a known refusal, and keep both direct retention checks above.
    const refusal = await db.$executeRawUnsafe('TRUNCATE "School" CASCADE').then(
      () => null, (error: { meta?: { code?: string; message?: string } }) => error.meta
    );
    expect([
      ["23514", "ERROR: retention_truncate_refused"],
      ["P0001", "ERROR: ContentBundleRecord is append-only: TRUNCATE is not permitted"],
    ]).toContainEqual([refusal?.code, refusal?.message]);
    expect(await db.school.count({ where: { id: { in: [A.school, B.school] } } })).toBe(2);
  });

  it("validator P1-b: an item can only be completed with the same learner's and school's evidence (checked at commit)", async () => {
    const it1 = insertItem(); await db.$executeRawUnsafe(it1.sql);
    const complete = (ev: string) => `UPDATE "RetentionScheduleItem" SET "completedAt"='2026-11-10 10:00',"completedEvidenceId"='${ev}',"dueOnAtCompletion"='2026-11-10',"lastGraceDayAtCompletion"='2026-11-13',timeliness='ON_TIME' WHERE id='${it1.id}'`;
    await db.learningEvent.createMany({ data: [
      { id: `${p}-ev-other-learner`, eventType: "t1.fixture.evidence", schoolId: A.school, studentId: A2.student },
      { id: `${p}-ev-other-school`, eventType: "t1.fixture.evidence", schoolId: B.school, studentId: A.student },
      { id: `${p}-ev-own`, eventType: "t1.fixture.evidence", schoolId: A.school, studentId: A.student },
    ] });
    expect(await state(complete(`${p}-ev-missing`)), "evidence that does not exist").toBe("23514");
    expect(await state(complete(`${p}-ev-other-learner`)), "another learner's evidence").toBe("23514");
    expect(await state(complete(`${p}-ev-other-school`)), "another school's evidence").toBe("23514");
    expect(await state(complete(`${p}-ev-own`)), "the learner's own evidence").toBe("OK");
  });

  it("founder R2 finding 1: the record id and createdAt can never be rewritten", async () => {
    const it1 = insertItem(); await db.$executeRawUnsafe(it1.sql);
    expect(await state(`UPDATE "RetentionScheduleItem" SET id='${p}-renamed' WHERE id='${it1.id}'`)).toBe("23514");
    expect(await state(`UPDATE "RetentionScheduleItem" SET "createdAt"='2020-01-01' WHERE id='${it1.id}'`)).toBe("23514");
  });

  it("founder R2 finding 2: unauthorized deletes are refused even with the setting (no audit, teacher, other school, other record, earlier transaction)", async () => {
    const it1 = insertItem(); await db.$executeRawUnsafe(it1.sql);
    const del = `DELETE FROM "RetentionScheduleItem" WHERE id='${it1.id}'`;
    const erased = (userId: string, schoolId: string, resourceId: string) => ({ userId, schoolId, action: "retention.learner_data.erased", resourceId });
    await expect(withBasis("LAWFUL_ERASURE", del, erased(A.teacher, A.school, A.student)), "a teacher's audit row").rejects.toThrow();
    await expect(withBasis("LAWFUL_ERASURE", del, erased(B.admin, A.school, A.student)), "another school's admin").rejects.toThrow();
    await expect(withBasis("LAWFUL_ERASURE", del, erased(A.admin, A.school, A2.student)), "an audit naming another learner").rejects.toThrow();
    await expect(withBasis("LAWFUL_ERASURE", del, { ...erased(A.admin, A.school, A.student), action: "something.else" }), "a different action").rejects.toThrow();
    await db.auditLog.create({ data: { ...erased(A.admin, A.school, A.student), resourceType: "t1.fixture" } }); // committed earlier
    await expect(withBasis("LAWFUL_ERASURE", del), "an audit row from an earlier transaction").rejects.toThrow();
    await expect(withBasis("DEMO_RESET", del, { userId: A.admin, schoolId: A.school, action: "demo.reset.retention", resourceId: A.school }), "demo reset by a non-platform admin").rejects.toThrow();
    expect(await db.retentionScheduleItem.count({ where: { id: it1.id } })).toBe(1);
  });

  it("founder R2 finding 3: while review records reference them, a class cannot move school and scheduled work cannot move class", async () => {
    const it1 = insertItem(); await db.$executeRawUnsafe(it1.sql);
    expect(await state(`UPDATE "Class" SET "schoolId"='${B.school}' WHERE id='${A.cls}'`)).toBe("23514");
    expect(await state(`UPDATE "ScheduledWork" SET "classId"='${A2.cls}' WHERE id='${A.work}'`)).toBe("23514");
    expect(await state(`UPDATE "Class" SET name='renamed is fine' WHERE id='${A.cls}'`), "other class edits stay allowed").toBe("OK");
  });

  it("a role without access to the review records can still save classes and scheduled lessons, and is still stopped from moving linked ones", async () => {
    const it1 = insertItem(); await db.$executeRawUnsafe(it1.sql);
    const role = `${p}-limited`, tables = ["Class", "ScheduledWork"];
    await db.$executeRawUnsafe(`CREATE ROLE "${role}" NOLOGIN NOBYPASSRLS`);
    try {
      await db.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${role}"`);
      for (const table of tables) {
        await db.$executeRawUnsafe(`GRANT SELECT, UPDATE ON "${table}" TO "${role}"`);
        await db.$executeRawUnsafe(`CREATE POLICY "${role}-${table}" ON "${table}" TO "${role}" USING (true)`);
      }
      const asLimited = (stmt: string) => db.$transaction(async (tx) => { await tx.$executeRawUnsafe(`SET LOCAL ROLE "${role}"`); return tx.$executeRawUnsafe(stmt); });
      // More than five: PostgreSQL then plans the guard once for all later saves, and reads the review table's rights with it.
      for (let save = 1; save <= 12; save += 1) {
        expect(await asLimited(`UPDATE "Class" SET "schoolId"="schoolId" WHERE id='${A.cls}'`), `class save ${save}`).toBe(1);
        expect(await asLimited(`UPDATE "ScheduledWork" SET "classId"="classId" WHERE id='${A.work}'`), `lesson save ${save}`).toBe(1);
      }
      await expect(asLimited(`UPDATE "Class" SET "schoolId"='${B.school}' WHERE id='${A.cls}'`)).rejects.toThrow(/retention_class_reparent_refused/);
      await expect(asLimited(`UPDATE "ScheduledWork" SET "classId"='${A2.cls}' WHERE id='${A.work}'`)).rejects.toThrow(/retention_work_reparent_refused/);
      await expect(asLimited('SELECT 1 FROM "RetentionScheduleItem"')).rejects.toThrow(/permission denied/);
    } finally {
      await db.$executeRawUnsafe(`DROP OWNED BY "${role}"`); await db.$executeRawUnsafe(`DROP ROLE "${role}"`);
    }
  });
});
