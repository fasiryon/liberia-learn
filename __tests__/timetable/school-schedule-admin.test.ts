// CoS P2-2: school admins read and set their own school's scheduling configuration; tenant-scoped, audited in the
// same transaction, and what is written is exactly what the timetable reader (one source) then reads.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ reorder: false, user: null as any, rows: [] as any[], classes: [] as any[], audits: [] as any[], failAudit: false, committed: true }));
const db = vi.hoisted(() => {
  const reorderFn = (v: any): any => Array.isArray(v) ? v.map(reorderFn) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorderFn(x)])) : v;
  const match = (r: any, w: any = {}) => Object.entries(w).every(([k, v]: [string, any]) =>
    v && typeof v === "object" && "in" in v ? v.in.includes(r[k]) : v && typeof v === "object" && "not" in v ? r[k] !== v.not : r[k] === v);
  const store = () => ({
    policyConfig: {
      findMany: async ({ where }: any) => h.rows.filter((r) => match(r, where)).map((r) => h.reorder ? { ...r, config: reorderFn(r.config) } : r),
      updateMany: async ({ where, data }: any) => { h.rows.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)); },
      upsert: async ({ where, update, create }: any) => { const r = h.rows.find((x) => x.id === where.id); if (r) Object.assign(r, update); else h.rows.push({ ...create }); },
    },
    class: { findMany: async ({ where }: any) => h.classes.filter((c) => match(c, where)) },
    auditLog: { create: async ({ data }: any) => { if (h.failAudit) throw new Error("audit down"); h.audits.push(data); return { id: "a" }; } },
  });
  return { ...store(), $transaction: async (fn: any) => {
    const snapshot = JSON.parse(JSON.stringify({ rows: h.rows, audits: h.audits }));
    try { return await fn(store()); } catch (e) { h.rows = snapshot.rows; h.audits = snapshot.audits; throw e; } } };
});
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => h.user }));

import { GET, PUT } from "@/app/api/admin/timetable/schedule-config/route";
import { readSchoolSchedule, SCHOOL_ROTATION_POLICY_KEY } from "@/lib/timetable/schoolRotation";

const rotation = { id: "g9", classIds: ["b9"], anchorDate: "2026-12-07", pattern: ["A", "B", "A", "B", "A", "B", "A", "B", "A", "B"], nonInstructionalDates: [] as string[] };
const cfg = (extra: any = {}) => ({ version: "school-rotation/1.0.0", schoolId: "s", scheduleModel: "BLOCK_90", rotations: [rotation], ...extra });
const URL0 = "http://localhost:3100/api/admin/timetable/schedule-config";
const req = (body?: any, url = URL0, headers: Record<string, string> = { "content-type": "application/json", host: "localhost:3100", origin: "http://localhost:3100", "sec-fetch-site": "same-origin" }) =>
  ({ url, nextUrl: new URL(url), headers: new Headers(headers), json: async () => body } as any);
// h.reorder: like jsonb, the store returns configs with keys reversed at every level (no key-order guarantee).

beforeEach(() => {
  // c811bc28 (Atlas): the CSRF check compares Origin with the configured ingress origin and the request Host.
  vi.stubEnv("NEXTAUTH_URL", "http://localhost:3100");
  h.reorder = false;
  h.user = { id: "admin-s", role: "ADMIN", schoolId: "s" }; h.audits = []; h.failAudit = false;
  h.classes = [{ id: "b9", schoolId: "s" }, { id: "other9", schoolId: "t" }];
  h.rows = [{ id: "s-timetable-rotation", policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId: "s", isActive: true, config: cfg() }];
});

describe("read", () => {
  it("returns the admin's own school config", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ schoolId: "s", status: "OK", config: { scheduleModel: "BLOCK_90" } });
  });
  it("refuses another school (403) and non-admins (403)", async () => {
    expect((await GET(req(undefined, "http://localhost:3100/api/admin/timetable/schedule-config?schoolId=t"))).status).toBe(403);
    h.user = { id: "t1", role: "TEACHER", schoolId: "s" };
    expect((await GET(req())).status).toBe(403);
  });
  it("shows an unreadable state rather than a guess", async () => {
    h.rows.push({ ...h.rows[0], id: "dup" });
    expect(await (await GET(req())).json()).toMatchObject({ status: "UNREADABLE", config: null });
  });
});

describe("write", () => {
  it("saves, audits in the same transaction, and the timetable reader sees exactly what was saved", async () => {
    const next = cfg({ rotations: [{ ...rotation, nonInstructionalDates: ["2026-12-09"] }] });
    const res = await PUT(req({ config: next }));
    expect(res.status).toBe(200);
    const read = await readSchoolSchedule(db as any, "s");
    expect(read).toEqual({ status: "OK", config: next });
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({ userId: "admin-s", schoolId: "s", action: "admin.timetable.schedule_config.updated",
      details: { scheduleModel: "BLOCK_90", rotationCount: 1, previousActiveCount: 1, pilotApprovalsBoundToPreviousConfigAreStale: true } });
    expect(h.audits[0].details.configSha256).not.toBe(h.audits[0].details.previousSha256);
  });
  it("heals an ambiguous state: other active rows are deactivated, one remains", async () => {
    h.rows.push({ ...h.rows[0], id: "dup" });
    expect((await PUT(req({ config: cfg() }))).status).toBe(200);
    expect(h.rows.filter((r) => r.isActive).map((r) => r.id)).toEqual(["s-timetable-rotation"]);
    expect((await readSchoolSchedule(db as any, "s")).status).toBe("OK");
  });
  it("refuses a config for another school, a rotation naming another school's class, and invalid configs; nothing changes", async () => {
    const before = JSON.stringify(h.rows);
    expect((await PUT(req({ config: cfg({ schoolId: "t" }) }))).status).toBe(403);
    expect((await PUT(req({ config: cfg({ rotations: [{ ...rotation, classIds: ["other9"] }] }) }))).status).toBe(403);
    expect((await PUT(req({ config: cfg({ scheduleModel: "TRADITIONAL_45" }) }))).status).toBe(400);
    expect((await PUT(req({ config: { junk: true } }))).status).toBe(400);
    expect((await PUT(req({ schoolId: "t", config: cfg() }))).status).toBe(403);
    expect(JSON.stringify(h.rows)).toBe(before); expect(h.audits).toHaveLength(0);
  });
  it("no change without its audit record: an audit failure rolls the write back", async () => {
    const before = JSON.stringify(h.rows); h.failAudit = true;
    const res = await PUT(req({ config: cfg({ rotations: [{ ...rotation, nonInstructionalDates: ["2026-12-09"] }] }) }));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(JSON.stringify(h.rows)).toBe(before);
  });
  it("audit chain links across writes even when the store reorders JSON keys (P2-A)", async () => {
    h.reorder = true;
    expect((await PUT(req({ config: cfg({ rotations: [{ ...rotation, nonInstructionalDates: ["2026-12-09"] }] }) }))).status).toBe(200);
    expect((await PUT(req({ config: cfg({ rotations: [{ ...rotation, nonInstructionalDates: ["2026-12-10"] }] }) }))).status).toBe(200);
    expect(h.audits).toHaveLength(2);
    expect(h.audits[1].details.previousSha256).toBe(h.audits[0].details.configSha256);
    expect(h.audits[1].details.previousUnreadable).toBe(false);
  });
  it("school closures (CoS P1-E, INTERIM): add, edit and remove are each audited and chained; a traditional school may set them", async () => {
    h.reorder = true;
    expect((await PUT(req({ config: cfg({ closures: ["2026-12-09"] }) }))).status).toBe(200);
    expect((await PUT(req({ config: cfg({ closures: ["2026-12-09", "2026-12-10"] }) }))).status).toBe(200);
    expect((await PUT(req({ config: cfg() }))).status).toBe(200);
    expect(h.audits.map((a) => a.details.closureCount)).toEqual([1, 2, 0]);
    for (let i = 1; i < 3; i++) expect(h.audits[i].details.previousSha256).toBe(h.audits[i - 1].details.configSha256);
    expect(new Set(h.audits.map((a) => a.details.configSha256)).size).toBe(3); // every closure edit changes the hash
    // The original config (no closures field) and the final one hash identically: optional, so old chains still link.
    expect(h.audits[2].details.configSha256).toBe(h.audits[0].details.previousSha256);
    expect((await PUT(req({ config: cfg({ scheduleModel: "TRADITIONAL_45", rotations: [], closures: ["2026-12-25"] }) }))).status).toBe(200);
    expect((await readSchoolSchedule(db as any, "s")).status).toBe("OK");
  });
  it("refuses duplicate or impossible closure dates; nothing changes", async () => {
    const before = JSON.stringify(h.rows);
    expect((await PUT(req({ config: cfg({ closures: ["2026-12-09", "2026-12-09"] }) }))).status).toBe(400);
    expect((await PUT(req({ config: cfg({ closures: ["2026-02-30"] }) }))).status).toBe(400);
    expect(JSON.stringify(h.rows)).toBe(before); expect(h.audits).toHaveLength(0);
  });
  it("an unreadable prior config is recorded as such, never hashed raw", async () => {
    h.rows[0].config = { junk: true };
    expect((await PUT(req({ config: cfg() }))).status).toBe(200);
    expect(h.audits[0].details).toMatchObject({ previousSha256: null, previousUnreadable: true });
  });
  it("refuses cross-origin and non-JSON writes before any read or write (SR-05)", async () => {
    const before = JSON.stringify(h.rows);
    for (const headers of [{ "content-type": "application/json", origin: "http://evil" }, { "content-type": "text/plain", origin: "http://localhost:3100" },
      { "content-type": "application/json" }, { "content-type": "application/json", origin: "http://localhost:3100", "sec-fetch-site": "cross-site" }])
      expect((await PUT(req({ config: cfg() }, URL0, headers))).status).toBe(403);
    expect(JSON.stringify(h.rows)).toBe(before); expect(h.audits).toHaveLength(0);
  });
  it("non-admins cannot write", async () => {
    h.user = { id: "t1", role: "TEACHER", schoolId: "s" };
    expect((await PUT(req({ config: cfg() }))).status).toBe(403);
  });
});
