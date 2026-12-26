/**
 * Atlas REVISE on 46eb2969 (P1, 2026-11-11) + FD-2 (founder decision A): POST /api/homework/grade.
 *  - G-3: official-grade authority is decided INSIDE the write transaction, on locked rows (the User row and, through
 *    authorizeClassAccessWithClient, the Class row FOR SHARE), so authority revoked before the transaction's reads is
 *    refused (403) with no submission, Grade or audit write. A pre-transaction global check is not authority.
 *  - FD-2: a demo (Records V2 governed) school is refused before any write: 409 RECORDS_V2_GOVERNED with exactly one
 *    refusal audit; if that audit cannot be written, 503 RECORDS_REFUSAL_AUDIT_UNAVAILABLE and still no write.
 *  - Legitimate non-demo class-teacher and admin paths are unchanged.
 * Database mocked here; the native revocation race and legitimate success at connection_limit=1 are in
 * __tests__/integration/gam-g3-concurrency (CoS db-integration).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const m = vi.hoisted(() => ({
  actor: { id: "teacher-A", role: "TEACHER", schoolId: "school-A" } as { id: string; role: string; schoolId: string },
  // What the GLOBAL client sees (stale) versus what the transaction sees on locked rows (current).
  globalClass: { schoolId: "school-A", teacherId: "teacher-A" },
  txClass: { schoolId: "school-A", teacherId: "teacher-A" } as { schoolId: string; teacherId: string | null } | null,
  txUser: { id: "teacher-A", role: "TEACHER", schoolId: "school-A" } as { id: string; role: string; schoolId: string | null } | null,
  sql: [] as string[],
  txUpdateMany: vi.fn(),
  gradeCreate: vi.fn(),
  gradeUpdate: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireRole: async () => m.actor }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: m.actor.schoolId }) }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: m.audit }));
vi.mock("@/lib/db", () => {
  const text = (q: unknown) => (Array.isArray(q) ? (q as string[]).join("?") : String((q as { sql?: string })?.sql ?? q));
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (q: unknown) => {
      const sql = text(q); m.sql.push(sql);
      if (/FROM "User"/.test(sql)) return m.txUser ? [m.txUser] : [];
      if (/FROM "Class"/.test(sql)) return m.txClass ? [m.txClass] : [];
      if (/FROM "TeacherAssignment"/.test(sql)) return [];
      return [];
    },
    class: { findUnique: async () => m.txClass },
    teacherAssignment: { findMany: async () => [] },
    auditLog: { findFirst: async () => null, findMany: async () => [] },
    homeworkSubmission: { findUnique: async () => ({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }), updateMany: m.txUpdateMany, findMany: async () => [{ teacherScore: 70 }] },
    grade: { findFirst: async () => null, create: m.gradeCreate, update: m.gradeUpdate },
  };
  return {
    prisma: {
      class: { findUnique: async () => m.globalClass },
      teacherAssignment: { findMany: async () => [] },
      homeworkSubmission: { findUnique: async () => ({ id: "sub-1", submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"], studentId: "stu-A", teacherScore: null, Homework: { classId: "class-A" } }) },
      $transaction: async (fn: (client: unknown) => Promise<unknown>) => fn(tx),
    },
  };
});

import { homeworkWork } from "@/lib/gam/seenWork";
import { POST } from "@/app/api/homework/grade/route";

const body = { submissionId: "sub-1", teacherScore: 80, teacherNotes: "ok", expectedTeacherScore: null, expectedRevision: null, seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }) };
const post = async () => { const res = await POST({ json: async () => body } as never); return { status: res.status, body: await res.json() }; };
const officialWrites = () => m.txUpdateMany.mock.calls.length + m.gradeCreate.mock.calls.length + m.gradeUpdate.mock.calls.length;
const officialAudits = () => m.audit.mock.calls.filter(([e]) => e?.action === "homework.grade.official").length;
const refusalAudits = () => m.audit.mock.calls.filter(([e]) => e?.action === "records.legacy_write.refused").length;

beforeEach(() => {
  m.actor = { id: "teacher-A", role: "TEACHER", schoolId: "school-A" };
  m.globalClass = { schoolId: "school-A", teacherId: "teacher-A" };
  m.txClass = { schoolId: "school-A", teacherId: "teacher-A" };
  m.txUser = { id: "teacher-A", role: "TEACHER", schoolId: "school-A" };
  m.sql = [];
  m.txUpdateMany.mockReset().mockResolvedValue({ count: 1 });
  m.gradeCreate.mockReset().mockResolvedValue({ id: "grade-1" });
  m.gradeUpdate.mockReset().mockResolvedValue({ id: "grade-1" });
  m.audit.mockReset().mockResolvedValue(undefined);
  vi.stubEnv("DEMO_SCHOOL_IDS", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("G-3: official-grade authority is decided on locked rows inside the write transaction", () => {
  it("legitimate class teacher (non-demo school): 200, with the Class and User rows read FOR SHARE in the transaction", async () => {
    expect((await post()).status).toBe(200);
    expect(officialAudits()).toBe(1);
    expect(m.sql.some((s) => /FROM "Class"/.test(s) && /FOR SHARE/.test(s))).toBe(true);
    expect(m.sql.some((s) => /FROM "User"/.test(s) && /FOR SHARE/.test(s))).toBe(true);
  });
  it("class teacher revoked before the transaction's read (the global client is stale): 403, no submission/Grade/audit write", async () => {
    m.txClass = { schoolId: "school-A", teacherId: "teacher-B" };
    const res = await post();
    expect(res.status).toBe(403);
    expect(officialWrites()).toBe(0);
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("account role changed or removed before the transaction's read: 403, no write", async () => {
    m.txUser = { id: "teacher-A", role: "STUDENT", schoolId: "school-A" };
    expect((await post()).status).toBe(403);
    m.txUser = null;
    expect((await post()).status).toBe(403);
    expect(officialWrites()).toBe(0);
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("a school ADMIN of the class's school is still allowed (legitimate path unchanged)", async () => {
    m.actor = { id: "admin-A", role: "ADMIN", schoolId: "school-A" };
    m.txUser = { id: "admin-A", role: "ADMIN", schoolId: "school-A" };
    expect((await post()).status).toBe(200);
    expect(officialAudits()).toBe(1);
  });
});

describe("FD-2: a demo (Records V2 governed) school cannot write official grades through the legacy route", () => {
  it("409 RECORDS_V2_GOVERNED, exactly one refusal audit, no official write", async () => {
    vi.stubEnv("DEMO_SCHOOL_IDS", "school-A");
    const res = await post();
    expect(res).toMatchObject({ status: 409, body: { code: "RECORDS_V2_GOVERNED" } });
    expect(refusalAudits()).toBe(1);
    expect(officialWrites()).toBe(0);
    expect(officialAudits()).toBe(0);
  });
  it("503 RECORDS_REFUSAL_AUDIT_UNAVAILABLE when the refusal audit fails; still no write", async () => {
    vi.stubEnv("DEMO_SCHOOL_IDS", "school-A");
    m.audit.mockRejectedValueOnce(new Error("audit store down"));
    const res = await post();
    expect(res).toMatchObject({ status: 503, body: { code: "RECORDS_REFUSAL_AUDIT_UNAVAILABLE" } });
    expect(officialWrites()).toBe(0);
  });
  it("a non-demo school is unaffected while other schools are governed", async () => {
    vi.stubEnv("DEMO_SCHOOL_IDS", "school-Z");
    expect((await post()).status).toBe(200);
    expect(refusalAudits()).toBe(0);
  });
});

describe("test-only helper fence", () => {
  it("no lib/, app/ or components/ module imports __tests__/helpers/lockedAuthorityTx (or any __tests__ module)", () => {
    const walk = (dir: string, out: string[] = []): string[] => { for (const n of readdirSync(dir)) { const p = join(dir, n);
      if (statSync(p).isDirectory()) { if (n !== "node_modules") walk(p, out); } else if (/[.](ts|tsx|js|mjs|cjs)$/.test(n)) out.push(p); } return out; };
    const offenders = ["lib", "app", "components"].flatMap((root) => walk(root))
      .filter((f) => /(from\s+|import\s*[(]\s*|require\s*[(]\s*)["'][^"']*(__tests__|lockedAuthorityTx)/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
