/**
 * The legacy-record guard, for the homework routes. The describe "P2-1" is copied word for word from
 * __tests__/security/fd2-audit-followup.test.ts at 5c18ab4e (the rest of that file tests writers that are not here yet).
 * The last describe is new: it pins what the homework routes answer when DEMO_MODE is on and DEMO_SCHOOL_IDS is not set.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const m = vi.hoisted(() => ({ dbAccess: [] as string[], audit: vi.fn() }));
const teacher = { id: "teacher-1", role: "TEACHER", schoolId: "real-school" };
vi.mock("@/lib/auth", () => ({ requireRole: async () => teacher, requireUser: async () => teacher }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: teacher.schoolId }) }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: m.audit, logAudit: vi.fn(), default: {} }));
vi.mock("@/lib/db", () => {
  const prisma = new Proxy({}, { get: (_t, name) => {
    if (name === "then") return undefined;
    m.dbAccess.push(String(name));
    throw new Error("unexpected db access " + String(name));
  } });
  return { prisma, default: prisma };
});

const refusals = () => m.audit.mock.calls.filter(([e]) => (e as { action?: string })?.action === "records.legacy_write.refused");

beforeEach(() => {
  m.dbAccess = [];
  m.audit.mockReset().mockResolvedValue(undefined);
  for (const k of ["DEMO_SCHOOL_IDS", "RECORDS_V2_SYNTHETIC_DEMO_ENABLED", "GAM_SYNTHETIC_DEMO_ENABLED", "DEMO_MODE"]) vi.stubEnv(k, "");
});
afterEach(() => vi.unstubAllEnvs());

describe("P2-1: the legacy guard fails closed", () => {
  it("a seeded demo school is governed even when DEMO_SCHOOL_IDS is empty", async () => {
    const { assertLegacyRecordWriteAllowed } = await import("@/lib/academic-records/demo/legacyGuard");
    await expect(assertLegacyRecordWriteAllowed("school-cha", "u")).rejects.toMatchObject({ status: 409, code: "RECORDS_V2_GOVERNED" });
    expect(refusals()).toHaveLength(1);
  });
  it.each(["RECORDS_V2_SYNTHETIC_DEMO_ENABLED=1", "GAM_SYNTHETIC_DEMO_ENABLED=1", "DEMO_MODE=true"])(
    "with %s and DEMO_SCHOOL_IDS empty, every school is refused 503 RECORDS_DEMO_CONFIG_INVALID", async (flag) => {
      const [k, v] = flag.split("="); vi.stubEnv(k, v);
      const { assertLegacyRecordWriteAllowed, legacyRecordRefusalResponse } = await import("@/lib/academic-records/demo/legacyGuard");
      const err = await assertLegacyRecordWriteAllowed("real-school", "u").catch((e) => e);
      expect(err).toMatchObject({ status: 503, code: "RECORDS_DEMO_CONFIG_INVALID" });
      expect(legacyRecordRefusalResponse(err)?.status).toBe(503);
    });
  it("a configured real deployment (no demo flag, DEMO_SCHOOL_IDS empty) is unchanged for a real school", async () => {
    const { assertLegacyRecordWriteAllowed } = await import("@/lib/academic-records/demo/legacyGuard");
    await expect(assertLegacyRecordWriteAllowed("real-school", "u")).resolves.toBeUndefined();
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("SEEDED_DEMO_SCHOOL_IDS is exactly the seed script's SCHOOL_DEFS ids (no drift)", async () => {
    const { SEEDED_DEMO_SCHOOL_IDS } = await import("@/lib/demo/seededSchoolIds");
    const src = readFileSync("scripts/seed-demo.ts", "utf8");
    const block = src.slice(src.indexOf("export const SCHOOL_DEFS"));
    const ids = [...block.slice(0, block.indexOf("];")).matchAll(/id:\s*"([^"]+)"/g)].map((x) => x[1]);
    expect([...SEEDED_DEMO_SCHOOL_IDS]).toEqual(ids);
  });
});

describe("RELEASE BLOCKER until settled: DEMO_MODE=true without DEMO_SCHOOL_IDS stops homework marking in every school", () => {
  const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
  const mark = { submissionId: "s1", teacherScore: 80, expectedTeacherScore: null, expectedRevision: null, seenTurnedInAt: "2026-11-05T10:00:00.000Z" };

  it.each(["grade", "review"])("the %s route answers a real school 503 and touches no record", async (name) => {
    vi.stubEnv("DEMO_MODE", "true");
    const { POST } = name === "grade" ? await import("@/app/api/homework/grade/route") : await import("@/app/api/homework/review/route");
    const res = await POST(post(mark));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("RECORDS_DEMO_CONFIG_INVALID");
    expect(m.dbAccess).toEqual([]);
  });

  it("with DEMO_SCHOOL_IDS set, a school outside the list gets past the guard", async () => {
    vi.stubEnv("DEMO_MODE", "true");
    vi.stubEnv("DEMO_SCHOOL_IDS", "school-cha");
    const { POST } = await import("@/app/api/homework/grade/route");
    const res = await POST(post(mark));
    expect(res.status).not.toBe(503);
    expect(m.dbAccess).toEqual(["homeworkSubmission"]);
  });
});
