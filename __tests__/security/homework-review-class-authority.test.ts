/**
 * homework/review authority (Atlas FD-2 hold; CoS ticket 2026-11-12): marking a homework submission reviewed and
 * triggering its AI feedback is decided on CLASS authority, not same-school membership. Only the class teacher of the
 * homework's class, or an ADMIN of that class's school (lib/authz/classAuthority class.grade.official), may do it.
 * The authority is read inside the transaction that writes, on rows locked FOR SHARE (the homework/grade pattern).
 * When the submission still needs AI grading, authority is decided before the grader call AND again in the write
 * transaction, so a revocation that commits in between leaves the submission unreviewed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

import { homeworkWork } from "@/lib/gam/seenWork";

type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({
  actor: { id: "t-class", role: "TEACHER", schoolId: "school-real" } as Record<string, unknown>,
  users: {} as Record<string, { id: string; role: string; schoolId: string | null }>,
  classes: {} as Record<string, { schoolId: string; teacherId: string | null }>,
  submission: null as Row | null,
  log: [] as string[],
  grade: vi.fn(),
  inTx: 0,
}));
vi.mock("@/lib/auth", () => ({ requireRole: async () => m.actor, requireUser: async () => m.actor }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: vi.fn(), logAudit: vi.fn(), default: {} }));
vi.mock("@/lib/ai/homework-grader", () => ({ HomeworkGrader: { suggest: m.grade } }));
vi.mock("@/lib/db", () => {
  const sqlOf = (a: unknown[]) => { const first = a[0] as { strings?: string[]; sql?: string } | string[];
    return Array.isArray(first) ? first.join("?") : (first?.sql ?? first?.strings?.join("?") ?? ""); };
  const valuesOf = (a: unknown[]) => { const first = a[0] as { values?: unknown[] }; return Array.isArray(a[0]) ? a.slice(1) : (first?.values ?? []); };
  const client = (tx: boolean) => ({
    $queryRaw: async (...a: unknown[]) => {
      const sql = sqlOf(a), values = valuesOf(a);
      m.log.push(`${tx ? "tx" : "app"}:queryRaw:${/"User"/.test(sql) ? "User" : /"Class"/.test(sql) ? "Class" : /"TeacherAssignment"/.test(sql) ? "TeacherAssignment" : "other"}${/FOR SHARE/.test(sql) ? ":FOR_SHARE" : ""}`);
      if (/"User"/.test(sql)) { const u = m.users[String(values[0])]; return u ? [u] : []; }
      if (/"Class"/.test(sql)) { const c = m.classes[String(values[0])]; return c && c.schoolId === values[1] ? [c] : []; }
      return [];
    },
    $executeRaw: async () => 0,
    class: { findUnique: async ({ where }: { where: { id: string } }) => m.classes[where.id] ?? null },
    teacherAssignment: { findMany: async () => [] },
    homeworkSubmission: {
      findUnique: async () => { m.log.push(`${tx ? "tx" : "app"}:submission.findUnique`); return m.submission && { ...m.submission }; },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const stored = m.submission!, { equals } = where.answers as { equals: unknown };
        if ((where.submittedAt as Date).getTime() !== (stored.submittedAt as Date).getTime() || JSON.stringify(equals) !== JSON.stringify(stored.answers) || where.aiScore !== stored.aiScore) return { count: 0 };
        m.log.push(`${tx ? "tx" : "app"}:submission.update`); Object.assign(m.submission!, data); return { count: 1 };
      },
    },
  });
  const prisma = { ...client(false), $transaction: async (fn: (tx: unknown) => unknown) => { m.inTx++; m.log.push("$transaction"); return fn(client(true)); } };
  return { prisma, default: prisma };
});

const submission = (graded: boolean): Row => ({ id: "sub-1", homeworkId: "hw-1", studentId: "st-1", aiScore: graded ? 80 : null, aiFeedback: graded ? { text: "ok" } : null,
  aiReviewed: false, submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"], Homework: { classId: "class-1" }, Student: { user: { schoolId: "school-real" } } });
const SUGGESTION = { overallScore: 77, overallFeedback: "For the answers read", questions: [] };
const post = async (extra: Row = {}) => {
  const { POST } = await import("@/app/api/homework/review/route");
  return POST(new Request("http://localhost/api/homework/review", { method: "POST", body: JSON.stringify({ submissionId: "sub-1", seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }), ...extra }) }));
};

beforeEach(() => {
  m.log = []; m.inTx = 0; m.grade.mockReset().mockResolvedValue(SUGGESTION);
  m.users = { "t-class": { id: "t-class", role: "TEACHER", schoolId: "school-real" }, "t-other": { id: "t-other", role: "TEACHER", schoolId: "school-real" },
    "admin-real": { id: "admin-real", role: "ADMIN", schoolId: "school-real" }, "admin-far": { id: "admin-far", role: "ADMIN", schoolId: "school-far" } };
  m.classes = { "class-1": { schoolId: "school-real", teacherId: "t-class" } };
  m.submission = submission(true);
  for (const k of ["DEMO_SCHOOL_IDS", "RECORDS_V2_SYNTHETIC_DEMO_ENABLED", "GAM_SYNTHETIC_DEMO_ENABLED", "DEMO_MODE"]) vi.stubEnv(k, "");
});

const as = (id: string) => { m.actor = { ...m.users[id] }; };

describe("homework/review authorises on class authority, not same school", () => {
  it("a same-school teacher who does not teach the homework's class is refused 403, with no write and no grader call", async () => {
    as("t-other");
    expect((await post()).status).toBe(403);
    expect(m.log.filter((e) => e.endsWith("submission.update"))).toEqual([]);
    m.submission = submission(false);
    expect((await post()).status).toBe(403);
    expect(m.grade).not.toHaveBeenCalled();
  });
  it("the class teacher may mark it reviewed; the authority and the write share one transaction on locked rows", async () => {
    as("t-class");
    const res = await post();
    expect(res.status).toBe(200);
    const tx = m.log.slice(m.log.indexOf("$transaction"));
    expect(tx).toEqual(expect.arrayContaining(["tx:queryRaw:User:FOR_SHARE", "tx:queryRaw:Class:FOR_SHARE", "tx:submission.update"]));
    expect(m.log.filter((e) => e === "app:submission.update")).toEqual([]);
    expect(m.grade).not.toHaveBeenCalled();
  });
  it("an ADMIN of the class's school may; an ADMIN of another school may not", async () => {
    as("admin-real");
    expect((await post()).status).toBe(200);
    m.log = [];
    as("admin-far");
    expect((await post()).status).toBe(403);
    expect(m.log.filter((e) => e.endsWith("submission.update"))).toEqual([]);
  });
  it("a session whose account row changed (role or school) is refused", async () => {
    as("t-class");
    m.users["t-class"] = { id: "t-class", role: "STUDENT", schoolId: "school-real" };
    expect((await post()).status).toBe(403);
    expect(m.log.filter((e) => e.endsWith("submission.update"))).toEqual([]);
  });
  it("ungraded: authority before the AI grader call, and again in the write transaction; a revocation in between leaves it unreviewed", async () => {
    as("t-class");
    m.submission = submission(false);
    expect((await post()).status).toBe(200);
    expect(m.grade.mock.calls).toEqual([["sub-1", homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] })]]);
    expect(m.submission).toMatchObject({ aiReviewed: true, aiScore: 77, aiFeedback: SUGGESTION });
    expect(m.inTx).toBe(2);
    m.log = []; m.inTx = 0; m.submission = submission(false); m.grade.mockReset().mockImplementation(async () => { m.classes["class-1"] = { schoolId: "school-real", teacherId: "someone-else" }; return SUGGESTION; });
    expect((await post()).status).toBe(403);
    expect(m.grade).toHaveBeenCalledTimes(1);
    expect(m.log.filter((e) => e.endsWith("submission.update"))).toEqual([]);
  });
  it("answers replaced after the page was opened are not marked reviewed, and nothing is graded", async () => {
    as("t-class");
    for (const [graded, work] of [true, false].flatMap((g) => [[g, { submittedAt: new Date("2026-11-05T11:00:00.000Z") }], [g, { answers: ["Other answers, same hand-in time"] }]] as const)) {
      m.submission = { ...submission(graded), ...work };
      const res = await post();
      expect([res.status, (await res.json()).code]).toEqual([409, "WORK_CHANGED"]);
      expect(m.submission.aiReviewed).toBe(false);
    }
    expect(m.grade).not.toHaveBeenCalled();
    as("t-other");
    expect((await post()).status).toBe(403);
  });
  it("answers replaced during the grading, with the same hand-in time, get neither the review nor the older suggestion", async () => {
    as("t-class");
    m.submission = submission(false);
    m.grade.mockImplementation(async () => { m.submission!.answers = ["New answers"]; return SUGGESTION; });
    expect((await post()).status).toBe(409);
    expect(m.submission).toMatchObject({ answers: ["New answers"], aiReviewed: false, aiScore: null });
  });
  it("another teacher's finished review of the new answers is left alone", async () => {
    as("t-class");
    m.submission = submission(false);
    const second = { answers: ["New answers"], aiScore: 50, aiFeedback: { text: "for the new answers" }, aiReviewed: true };
    m.grade.mockImplementation(async () => { Object.assign(m.submission!, second); return SUGGESTION; });
    const res = await post();
    expect([res.status, (await res.json()).code]).toEqual([409, "WORK_CHANGED"]);
    expect(m.submission).toMatchObject(second);
  });
  it("two reviews of the same answers: the first one saved stands, and both teachers see it", async () => {
    as("t-class");
    m.submission = submission(false);
    m.grade.mockImplementation(async () => { Object.assign(m.submission!, { aiScore: 50, aiFeedback: { text: "first" }, aiReviewed: true }); return SUGGESTION; });
    const res = await post();
    expect(res.status).toBe(200);
    expect((await res.json()).submission).toMatchObject({ aiScore: 50, aiFeedback: { text: "first" } });
  });
  it("asks for a reload when the page does not say which answers it showed", async () => {
    as("t-class");
    const res = await post({ seenWork: undefined });
    expect([res.status, (await res.json()).error]).toEqual([400, "Reload the page, read the work and mark it again."]);
  });
  it("declares the class authority in its route policy", () => {
    const src = readFileSync("app/api/homework/review/route.ts", "utf8");
    expect(src.split("\n")[0]).toMatch(/^\/\/ route-policy: auth=session; scope=record; authority=class-teacher-or-school-admin;/);
    expect(src).toContain('fn: "class.grade.official"');
    expect(src).not.toMatch(/submission\.Student\.user\.schoolId !== teacher\.schoolId/);
  });
});
