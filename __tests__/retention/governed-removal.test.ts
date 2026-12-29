/**
 * Founder gate-3 REVISE (2026-11-15), app write boundaries:
 *  4. closures: only an ADMIN of the school (account re-read FOR SHARE in the transaction) creates, removes or corrects
 *     a closure; every change writes a REQUIRED audit row in the same transaction; a correction is remove + create
 *     (two audits) under basis CLOSURE_CORRECTION; rows are never updated in place.
 *  5. lawful erasure of a learner's retention data: ADMIN of the learner's school, a recorded request reference, basis
 *     LAWFUL_ERASURE set transaction-locally BEFORE the delete, audited with the count (no content).
 *  6. a calendar date is accepted only if it is a real date (2026-02-30 refused) at every app write boundary.
 *  Demo reset declares basis DEMO_RESET before deleting retention items.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const audit = vi.hoisted(() => ({ fail: false, entries: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: vi.fn(async (entry: Record<string, unknown>) => {
  if (audit.fail) throw new Error("audit_down"); audit.entries.push(entry);
}) }));

import { isRealLocalDate } from "@/lib/retention/schedulePolicy";
import { createSchoolClosure, removeSchoolClosure, correctSchoolClosure } from "@/lib/retention/closures";
import { eraseLearnerRetentionData } from "@/lib/retention/removal";

const USERS: Record<string, { id: string; role: string; schoolId: string }> = {
  "admin-1": { id: "admin-1", role: "ADMIN", schoolId: "school-1" },
  "teacher-1": { id: "teacher-1", role: "TEACHER", schoolId: "school-1" },
  "admin-2": { id: "admin-2", role: "ADMIN", schoolId: "school-2" },
};
function fakeDb(opts: { closure?: { id: string; schoolId: string; date: string } | null; studentSchool?: string | null; erased?: number } = {}) {
  const calls: string[] = [];
  const tx = {
    $queryRaw: vi.fn(async (sql: { strings?: readonly string[]; values: unknown[] }) => {
      const text = (sql.strings ?? []).join("?");
      calls.push(text.includes("set_config") ? `set_config:${sql.values[0]}` : text.includes('"Student"') ? "student" : text.includes('FROM "User"') ? "account" : "raw");
      if (text.includes("set_config")) return [{ ok: sql.values[0] }];
      if (text.includes('"Student"')) return opts.studentSchool === null ? [] : [{ schoolId: opts.studentSchool ?? "school-1" }];
      if (text.includes('FROM "SchoolClosure"')) { calls.pop(); calls.push("closure.find"); const c = opts.closure === undefined ? { id: "cl-1", schoolId: "school-1", date: "2026-11-11" } : opts.closure; return c ? [c] : []; }
      if (text.includes('FROM "User"')) { const u = USERS[sql.values[0] as string]; return u ? [u] : []; }
      return [];
    }),
    schoolClosure: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { calls.push("closure.create"); return { id: "cl-new", ...data }; }),
      findFirst: vi.fn(async () => { calls.push("closure.find"); return opts.closure === undefined ? { id: "cl-1", schoolId: "school-1", date: "2026-11-11" } : opts.closure; }),
      deleteMany: vi.fn(async () => { calls.push("closure.delete"); return { count: 1 }; }),
      update: vi.fn(), updateMany: vi.fn(),
    },
    retentionScheduleItem: { count: vi.fn(async () => opts.erased ?? 3), deleteMany: vi.fn(async () => { calls.push("items.delete"); return { count: opts.erased ?? 3 }; }) },
  };
  const db = { calls, tx, $transaction: vi.fn(async (fn: (t: unknown) => unknown) => fn(tx)) };
  return db;
}
const viewer = (id: string) => ({ id, role: USERS[id]?.role ?? "ADMIN", schoolId: USERS[id]?.schoolId ?? "school-1" });
const reset = () => { audit.fail = false; audit.entries.length = 0; };

describe("6. real calendar dates", () => {
  it("accepts only real YYYY-MM-DD dates", () => {
    for (const ok of ["2026-11-11", "2028-02-29", "2026-12-31"]) expect(isRealLocalDate(ok), ok).toBe(true);
    for (const bad of ["2026-02-30", "2026-02-29", "2026-13-01", "2026-11-31", "2026-1-01", "11/11/2026", "", null, undefined, 20261111]) expect(isRealLocalDate(bad as never), String(bad)).toBe(false);
  });
});

describe("4. closures: audited, ADMIN of the school, never updated in place", () => {
  it("create: account re-read in the transaction, real date and reason required, audit in the same transaction", async () => {
    reset(); const db = fakeDb();
    const out = await createSchoolClosure(db as never, viewer("admin-1"), { date: "2026-11-11", reason: " Independence holiday " });
    expect(out).toMatchObject({ ok: true });
    expect(db.calls).toEqual(["account", "closure.create"]);
    expect(db.tx.schoolClosure.create).toHaveBeenCalledWith({ data: expect.objectContaining({ schoolId: "school-1", date: "2026-11-11", reason: "Independence holiday", createdById: "admin-1" }) });
    expect(audit.entries).toEqual([expect.objectContaining({ action: "retention.closure.created", schoolId: "school-1", userId: "admin-1" })]);
  });
  it("create refusals: not an ADMIN, invalid date, blank reason; nothing is written", async () => {
    reset();
    for (const [v, input, code] of [["teacher-1", { date: "2026-11-11", reason: "x" }, "FORBIDDEN"], ["admin-1", { date: "2026-02-30", reason: "x" }, "INVALID_DATE"],
      ["admin-1", { date: "2026-11-11", reason: "   " }, "INVALID_REASON"]] as const) {
      const db = fakeDb();
      expect(await createSchoolClosure(db as never, viewer(v), input)).toEqual({ ok: false, code });
      expect(db.tx.schoolClosure.create).not.toHaveBeenCalled();
    }
    expect(audit.entries).toEqual([]);
  });
  it("remove: only within the admin's school, basis CLOSURE_CORRECTION before the delete, audited; another school's closure is NOT_FOUND", async () => {
    reset(); const db = fakeDb();
    expect(await removeSchoolClosure(db as never, viewer("admin-1"), { closureId: "cl-1", reason: "entered on the wrong day" })).toMatchObject({ ok: true });
    expect(db.calls).toEqual(["account", "closure.find", "set_config:CLOSURE_CORRECTION", "closure.delete"]);
    expect(audit.entries).toEqual([expect.objectContaining({ action: "retention.closure.removed", resourceId: "cl-1" })]);
    reset(); const other = fakeDb({ closure: null });
    expect(await removeSchoolClosure(other as never, viewer("admin-2"), { closureId: "cl-1", reason: "x" })).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(other.tx.schoolClosure.deleteMany).not.toHaveBeenCalled();
  });
  it("correct: remove + create in ONE transaction with two audits; never an in-place update", async () => {
    reset(); const db = fakeDb();
    expect(await correctSchoolClosure(db as never, viewer("admin-1"), { closureId: "cl-1", date: "2026-11-12", reason: "official date moved" })).toMatchObject({ ok: true });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.calls).toEqual(["account", "closure.find", "set_config:CLOSURE_CORRECTION", "closure.delete", "closure.create"]);
    expect(audit.entries.map((e) => e.action)).toEqual(["retention.closure.removed", "retention.closure.created"]);
    expect(db.tx.schoolClosure.update).not.toHaveBeenCalled();
    expect(db.tx.schoolClosure.updateMany).not.toHaveBeenCalled();
  });
  it("an audit failure fails the change (the transaction rolls back)", async () => {
    reset(); audit.fail = true;
    await expect(createSchoolClosure(fakeDb() as never, viewer("admin-1"), { date: "2026-11-11", reason: "x" })).rejects.toThrow("audit_down");
  });
});

describe("5. lawful erasure of a learner's retention data", () => {
  it("ADMIN of the learner's school + request reference; basis before delete; audited with the count only", async () => {
    reset(); const db = fakeDb({ erased: 4 });
    expect(await eraseLearnerRetentionData(db as never, viewer("admin-1"), { studentId: "stu-1", requestRef: "DSR-2026-001" })).toEqual({ ok: true, removed: 4 });
    expect(db.calls).toEqual(["account", "student", "set_config:LAWFUL_ERASURE", "items.delete"]);
    expect(db.tx.retentionScheduleItem.deleteMany).toHaveBeenCalledWith({ where: { studentId: "stu-1", schoolId: "school-1" } });
    expect(audit.entries).toEqual([expect.objectContaining({ action: "retention.learner_data.erased", resourceId: "stu-1",
      details: { removed: 4, requestRef: "DSR-2026-001", basis: "LAWFUL_ERASURE" } })]);
  });
  it("refuses: no request reference, a teacher, a learner of another school; nothing deleted", async () => {
    reset();
    for (const [v, input, opts, code] of [["admin-1", { studentId: "stu-1", requestRef: " " }, {}, "INVALID_REQUEST"], ["teacher-1", { studentId: "stu-1", requestRef: "DSR-1" }, {}, "FORBIDDEN"],
      ["admin-1", { studentId: "stu-9", requestRef: "DSR-1" }, { studentSchool: "school-2" }, "NOT_FOUND"]] as const) {
      const db = fakeDb(opts);
      expect(await eraseLearnerRetentionData(db as never, viewer(v), input)).toEqual({ ok: false, code });
      expect(db.tx.retentionScheduleItem.deleteMany).not.toHaveBeenCalled();
    }
    expect(audit.entries).toEqual([]);
  });
});

describe("demo reset declares its basis", () => {
  it("sets basis DEMO_RESET in the reset transaction before deleting retention items", () => {
    const src = readFileSync("lib/demo/reset.ts", "utf8");
    const basis = src.indexOf("set_config('liberialearn.retention_delete_basis', 'DEMO_RESET', true)");
    expect(basis).toBeGreaterThan(src.indexOf("prisma.$transaction(["));
    expect(basis).toBeLessThan(src.indexOf("prisma.retentionScheduleItem.deleteMany("));
  });
  it("founder gate-3 R2: writes the platform-admin audit row per school before deleting retention items", () => {
    const src = readFileSync("lib/demo/reset.ts", "utf8");
    const audit = src.indexOf('action: "demo.reset.retention"');
    expect(audit).toBeGreaterThan(src.indexOf("prisma.$transaction(["));
    expect(audit).toBeLessThan(src.indexOf("prisma.retentionScheduleItem.deleteMany("));
    expect(readFileSync("app/api/demo/reset/route.ts", "utf8")).toMatch(/actorId: actor.id/);
  });
});
