/** FD-1 (founder rule): the school-admin scheduling-config write is a DB transaction, so it must pass at
 * connection_limit=1 on real PostgreSQL. Disposable IPv4-loopback database only; synthetic rows only.
 * Covers: write, ambiguous-state heal, audit-failure rollback (Postgres rolls back), another tenant's class -> 403 with
 * nothing written, and the timetable reader seeing exactly what was written (one source).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@prisma/client";

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_SCHED_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" &&
    /^\/t1_sched_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1";
} catch { /* No external database. */ }
if (process.env.LL_SCHED_DB_TEST === "1" && !admitted) throw Error("schedule-config native test requires its own IPv4 loopback database at connection_limit=1");

const A = "sched-school-a", B = "sched-school-b", KEY = "SCHOOL_TIMETABLE_ROTATION";
const rotation = (classIds: string[], closures: string[] = []) => ({ id: "r1", classIds, anchorDate: "2026-12-07",
  pattern: ["A", "B", "A", "B", "A", "B", "A", "B", "A", "B"], nonInstructionalDates: closures });
const cfg = (closures: string[] = [], classIds = ["sched-a-b9"]) => ({ version: "school-rotation/1.0.0", schoolId: A, scheduleModel: "BLOCK_90", rotations: [rotation(classIds, closures)] });

describe.skipIf(!admitted)("FD-1: school scheduling config write at connection_limit=1", () => {
  let db: PrismaClient;
  let admin: typeof import("@/lib/timetable/schoolScheduleAdmin");
  let reader: typeof import("@/lib/timetable/schoolRotation");
  const active = () => db.policyConfig.findMany({ where: { policyKey: KEY, schoolId: A, isActive: true }, orderBy: { id: "asc" } });
  const audits = () => db.auditLog.findMany({ where: { action: "admin.timetable.schedule_config.updated", schoolId: A }, orderBy: { createdAt: "asc" } });
  const write = (config: unknown, client: any = db) => admin.writeScheduleForAdmin(client, { schoolId: A, actorId: "sched-admin-a", config, traceId: "t" });

  beforeAll(async () => {
    const { PrismaClient } = await import("@prisma/client"); db = new PrismaClient();
    admin = await import("@/lib/timetable/schoolScheduleAdmin"); reader = await import("@/lib/timetable/schoolRotation");
    await db.school.createMany({ data: [{ id: A, name: "Synthetic Sched A" }, { id: B, name: "Synthetic Sched B" }] });
    await db.user.create({ data: { id: "sched-admin-a", email: "sched-admin-a@example.invalid", role: "ADMIN", schoolId: A } });
    await db.class.createMany({ data: [{ id: "sched-a-b9", schoolId: A, name: "A B9", subject: "MATH" }, { id: "sched-b-b9", schoolId: B, name: "B B9", subject: "MATH" }] });
  }, 60_000);
  afterAll(async () => { await db?.$disconnect(); });

  it("writes one active config with its audit, and the timetable reader sees exactly it", async () => {
    await write(cfg(["2026-12-09"]));
    expect((await active()).map((r) => r.id)).toEqual([`${A}-timetable-rotation`]);
    expect(await reader.readSchoolSchedule(db, A)).toEqual({ status: "OK", config: cfg(["2026-12-09"]) });
    expect(await audits()).toHaveLength(1);
  });

  it("audit chain links across writes through jsonb (previousSha256 === prior configSha256)", async () => {
    await write(cfg(["2026-12-10"]));
    const [first, second] = (await audits()).map((a) => a.details as any);
    expect(second.previousSha256).toBe(first.configSha256);
  });

  it("heals an ambiguous state in one transaction", async () => {
    await db.policyConfig.create({ data: { id: "sched-dup", policyKey: KEY, scope: "SCHOOL", schoolId: A, isActive: true, config: cfg(), createdById: "sched-admin-a" } });
    expect((await reader.readSchoolSchedule(db, A)).status).toBe("UNREADABLE");
    await write(cfg());
    expect((await active()).map((r) => r.id)).toEqual([`${A}-timetable-rotation`]);
    expect((await audits()).at(-1)!.details).toMatchObject({ previousActiveCount: 2, previousUnreadable: true });
  });

  it("an audit failure rolls the whole write back (no change without its record)", async () => {
    const beforeRows = JSON.stringify(await db.policyConfig.findMany({ where: { schoolId: A }, orderBy: { id: "asc" } }));
    const beforeAudits = (await audits()).length;
    const failingAudit = { policyConfig: db.policyConfig, $transaction: (fn: any) => db.$transaction((tx) =>
      fn(new Proxy(tx, { get: (t: any, k) => k === "auditLog" ? { create: async () => { throw new Error("audit down"); } } : t[k] }))) };
    await expect(write(cfg(["2026-12-11"]), failingAudit)).rejects.toThrow("audit down");
    expect(JSON.stringify(await db.policyConfig.findMany({ where: { schoolId: A }, orderBy: { id: "asc" } }))).toBe(beforeRows);
    expect(await audits()).toHaveLength(beforeAudits);
  });

  it("another tenant's class is refused (403) and nothing is written", async () => {
    const beforeRows = JSON.stringify(await db.policyConfig.findMany({ where: { schoolId: A }, orderBy: { id: "asc" } }));
    const beforeAudits = (await audits()).length;
    await expect(write(cfg([], ["sched-a-b9", "sched-b-b9"]))).rejects.toMatchObject({ status: 403, message: "rotation_class_outside_school" });
    expect(JSON.stringify(await db.policyConfig.findMany({ where: { schoolId: A }, orderBy: { id: "asc" } }))).toBe(beforeRows);
    expect(await audits()).toHaveLength(beforeAudits);
  });
});
