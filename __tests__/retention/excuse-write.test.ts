/**
 * D-RET excuse write (spec §3 Authority, CoS correction "teacher write = EXCUSE only").
 *
 * Contract:
 *  - Gate: DRET_ENABLED off -> DISABLED, no transaction. A reason is required (trimmed, 1..500 chars) and checked
 *    before any read. A viewer without a school is refused before any read.
 *  - One transaction, in this order: the account row FOR SHARE must still match the session (role, school) [the
 *    homework/review pattern]; the item FOR UPDATE within the viewer's school (another school's item is NOT_FOUND, never
 *    distinguishable); class.grade.official on the transaction client (class teacher or school ADMIN); then a
 *    conditional update that only excuses a still-open item; then a REQUIRED audit row in the same transaction.
 *  - A completed item cannot be excused (ALREADY_COMPLETED); an excused one cannot be re-excused (ALREADY_EXCUSED).
 *    A conditional update that matches no row (a completion or excuse committed first) is CONFLICT: no audit, no write.
 *  - Nobody can backdate, extend, reschedule, complete or create credit: the write sets ONLY excusedAt (server clock),
 *    excusedById (the viewer) and excuseReason. An audit failure rolls the whole excuse back.
 *  (True concurrency and revocation-mid-write are pinned by the native pool-1 suite, spec §4.3.)
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
import { excuseRetentionItem } from "@/lib/retention/excuse";

type Item = { id: string; schoolId: string; classId: string; studentId: string; completedAt: Date | null; excusedAt: Date | null };
const NOW = new Date("2026-11-18T10:00:00Z");
const USERS: Record<string, { id: string; role: string; schoolId: string | null }> = {
  "teacher-a": { id: "teacher-a", role: "TEACHER", schoolId: "school-1" },
  "teacher-b": { id: "teacher-b", role: "TEACHER", schoolId: "school-1" },
  "admin-1": { id: "admin-1", role: "ADMIN", schoolId: "school-1" },
};
const CLASSES: Record<string, { schoolId: string; teacherId: string | null }> = { "class-a": { schoolId: "school-1", teacherId: "teacher-a" } };

function fakeDb(opts: { item?: Partial<Item> | null; updated?: number; users?: typeof USERS; auditFails?: boolean; leftClass?: boolean } = {}) {
  const steps: string[] = [];
  const item: Item | null = opts.item === null ? null
    : { id: "item-1", schoolId: "school-1", classId: "class-a", studentId: "stu-1", completedAt: null, excusedAt: null, ...opts.item };
  const users = opts.users ?? USERS;
  const tx = {
    $queryRaw: vi.fn(async (sql: { strings?: readonly string[]; sql?: string; values: unknown[] }) => {
      const text = sql.sql ?? (sql.strings ?? []).join("?");
      if (/FROM "User"/.test(text)) { steps.push(`user${/FOR SHARE/.test(text) ? ":share" : ""}`); const u = users[sql.values[0] as string]; return u ? [u] : []; }
      if (/FROM "RetentionScheduleItem"/.test(text)) {
        steps.push(`item${/FOR UPDATE/.test(text) ? ":update" : ""}`);
        const [id, school] = sql.values as [string, string];
        return item && item.id === id && item.schoolId === school ? [item] : [];
      }
      if (/FROM "Enrollment"/.test(text)) { steps.push(`enrollment${/FOR SHARE/.test(text) ? ":share" : ""}`); return opts.leftClass ? [] : [{ id: "enr-1" }]; }
      if (/FROM "Class"/.test(text)) {
        steps.push(`class${/FOR SHARE/.test(text) ? ":share" : ""}`);
        const [id, school] = sql.values as [string, string];
        const c = CLASSES[id]; return c && c.schoolId === school ? [c] : [];
      }
      return [];
    }),
    class: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => CLASSES[where.id] ?? null) },
    retentionScheduleItem: { updateMany: vi.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => { steps.push("update"); return { count: opts.updated ?? 1 }; }) },
    auditLog: { create: vi.fn(async (_args: { data: Record<string, unknown> }) => { steps.push("audit"); if (opts.auditFails) throw new Error("audit down"); return { id: "audit-1" }; }) },
  };
  const db = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { db, tx, steps };
}
const teacherA = { id: "teacher-a", role: "TEACHER", schoolId: "school-1" };
const run = (f: ReturnType<typeof fakeDb>, viewer: { id: string; role: string; schoolId: string | null } = teacherA, reason: unknown = "Learner was ill (clinic note)") =>
  excuseRetentionItem(f.db as never, viewer, { itemId: "item-1", reason: reason as string }, NOW, { enabled: true });

describe("excuseRetentionItem: gates before any read", () => {
  it("is DISABLED with DRET off and opens no transaction", async () => {
    const f = fakeDb();
    expect(await excuseRetentionItem(f.db as never, teacherA, { itemId: "item-1", reason: "ill" }, NOW, { enabled: false })).toEqual({ ok: false, code: "DISABLED" });
    expect(f.db.$transaction).not.toHaveBeenCalled();
  });
  it.each([[""], ["   "], [42], [null], ["x".repeat(501)]])("refuses reason %j as INVALID_REASON with no transaction", async (reason) => {
    const f = fakeDb();
    expect(await run(f, teacherA, reason)).toEqual({ ok: false, code: "INVALID_REASON" });
    expect(f.db.$transaction).not.toHaveBeenCalled();
  });
  it("refuses a viewer with no school (FORBIDDEN) with no transaction", async () => {
    const f = fakeDb();
    expect(await run(f, { ...teacherA, schoolId: null })).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(f.db.$transaction).not.toHaveBeenCalled();
  });
});

describe("excuseRetentionItem: one transaction", () => {
  it("the class teacher excuses an open item: account FOR SHARE, item FOR UPDATE, class FOR SHARE, conditional write, audit", async () => {
    const f = fakeDb();
    expect(await run(f, teacherA, "  Learner was ill (clinic note)  ")).toEqual({ ok: true, itemId: "item-1", excusedAt: NOW.toISOString() });
    expect(f.steps).toEqual(["user:share", "item:update", "class:share", "enrollment:share", "update", "audit"]);
    const { where, data } = f.tx.retentionScheduleItem.updateMany.mock.calls[0][0];
    expect(where).toEqual({ id: "item-1", schoolId: "school-1", classId: "class-a", completedAt: null, excusedAt: null });
    expect(data).toEqual({ excusedAt: NOW, excusedById: "teacher-a", excuseReason: "Learner was ill (clinic note)" });
    const audit = f.tx.auditLog.create.mock.calls[0][0].data;
    expect(audit).toMatchObject({ userId: "teacher-a", action: "retention.item.excused", resourceType: "RetentionScheduleItem", resourceId: "item-1", schoolId: "school-1" });
    expect(JSON.stringify(audit)).toContain("class-a");
    expect(JSON.stringify(audit)).toContain("stu-1");
  });

  it("a school ADMIN may excuse", async () => {
    const f = fakeDb();
    expect(await run(f, { id: "admin-1", role: "ADMIN", schoolId: "school-1" })).toMatchObject({ ok: true });
  });

  it("another teacher of the school is FORBIDDEN: no write, no audit", async () => {
    const f = fakeDb();
    expect(await run(f, { id: "teacher-b", role: "TEACHER", schoolId: "school-1" })).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(f.tx.retentionScheduleItem.updateMany).not.toHaveBeenCalled();
    expect(f.tx.auditLog.create).not.toHaveBeenCalled();
  });

  it("an account whose role or school changed since the session is FORBIDDEN before the item is read", async () => {
    const changed = { ...USERS, "teacher-a": { id: "teacher-a", role: "STUDENT", schoolId: "school-1" } };
    const f = fakeDb({ users: changed });
    expect(await run(f)).toEqual({ ok: false, code: "FORBIDDEN" });
    expect(f.steps).toEqual(["user:share"]);
    const gone = fakeDb({ users: {} });
    expect(await run(gone)).toEqual({ ok: false, code: "FORBIDDEN" });
  });

  it("an item in another school, or missing, is NOT_FOUND (indistinguishable), before authority", async () => {
    const other = fakeDb({ item: { schoolId: "school-2" } });
    expect(await run(other)).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(other.steps).toEqual(["user:share", "item:update"]);
    expect(await run(fakeDb({ item: null }))).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("a completed item cannot be excused; an excused item cannot be re-excused", async () => {
    const done = fakeDb({ item: { completedAt: new Date("2026-11-17T09:00:00Z") } });
    expect(await run(done)).toEqual({ ok: false, code: "ALREADY_COMPLETED" });
    const excused = fakeDb({ item: { excusedAt: new Date("2026-11-17T09:00:00Z") } });
    expect(await run(excused)).toEqual({ ok: false, code: "ALREADY_EXCUSED" });
    for (const f of [done, excused]) { expect(f.tx.retentionScheduleItem.updateMany).not.toHaveBeenCalled(); expect(f.tx.auditLog.create).not.toHaveBeenCalled(); }
  });

  it("a conditional write that matches nothing (lost race) is CONFLICT with no audit", async () => {
    const f = fakeDb({ updated: 0 });
    expect(await run(f)).toEqual({ ok: false, code: "CONFLICT" });
    expect(f.tx.auditLog.create).not.toHaveBeenCalled();
  });

  it("an audit failure fails the whole transaction (the excuse is rolled back, never silent)", async () => {
    const f = fakeDb({ auditFails: true });
    await expect(run(f)).rejects.toThrow();
  });

  it("Atlas R3 return: a learner who left the class is LEARNER_LEFT_CLASS (enrolment read FOR SHARE), with no write and no audit", async () => {
    const f = fakeDb({ leftClass: true });
    expect(await run(f)).toEqual({ ok: false, code: "LEARNER_LEFT_CLASS" });
    expect(f.steps).toEqual(["user:share", "item:update", "class:share", "enrollment:share"]);
  });
});
