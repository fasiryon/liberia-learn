/**
 * Atlas REVISE on 46eb2969 (P1) + FD-2, on REAL PostgreSQL at connection_limit=1 (founder FD-1: every DB-transaction
 * feature passes at pool 1). POST /api/homework/grade with the real `@/lib/db` client; only the session/tenant lookup and
 * one audit hook (a one-shot pause before the official-grade audit, a one-shot refusal-audit fault) are substituted.
 *  - legitimate class-teacher official mark succeeds at pool 1;
 *  - authority revoked before the request's transaction reads it: 403, no Grade, no official audit;
 *  - revocation RACE: while the grade transaction is open (paused after its locked authority reads), a concurrent
 *    Class.teacherId change on a second connection cannot commit until the grade transaction has committed;
 *  - FD-2: a governed demo school gets 409 RECORDS_V2_GOVERNED + exactly one refusal audit, 503 if that audit fails,
 *    and no official write either way.
 * Admission: LL_GAM_G3_DB_TEST=1 and a loopback DATABASE_URL (as the sibling suite); a skip in the job is a failure.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { homeworkWork } from "@/lib/gam/seenWork";

const url = process.env.DATABASE_URL ?? "";
const loopback = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
const enabled = process.env.LL_GAM_G3_DB_TEST === "1" && loopback;
const base = url.replace(/[?&]connection_limit=\d+/, "");
// Pool 1 for the app client (the app default), set before @/lib/db is created.
if (enabled) process.env.DATABASE_URL = `${base}${base.includes("?") ? "&" : "?"}connection_limit=1`;

const h = vi.hoisted(() => ({
  actor: { id: "", role: "TEACHER", schoolId: "" },
  pauseBeforeOfficialAudit: null as null | (() => Promise<void>),
  failNextRefusalAudit: false,
}));
vi.mock("@/lib/auth", () => ({ requireRole: async () => h.actor }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: h.actor.schoolId }) }));
vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return {
    ...actual,
    logAuditRequired: async (...args: Parameters<typeof actual.logAuditRequired>) => {
      const action = (args[0] as { action?: string })?.action;
      if (action === "records.legacy_write.refused" && h.failNextRefusalAudit) { h.failNextRefusalAudit = false; throw new Error("injected refusal-audit failure"); }
      if (action === "homework.grade.official" && h.pauseBeforeOfficialAudit) { const pause = h.pauseBeforeOfficialAudit; h.pauseBeforeOfficialAudit = null; await pause(); }
      return actual.logAuditRequired(...args);
    },
  };
});

describe("gam-g3-authority admission", () => {
  it("states whether this run is admitted (loopback DATABASE_URL + LL_GAM_G3_DB_TEST=1)", () => {
    expect(typeof enabled).toBe("boolean");
  });
});

describe.skipIf(!enabled)("official-grade authority and FD-2 on real PostgreSQL, connection_limit=1", () => {
  const s = `g3a-${Date.now().toString(36)}`;
  const ids = { school: `${s}-school`, cls: `${s}-class`, teacher: `${s}-teacher`, other: `${s}-other`, studentUser: `${s}-stu-user`, student: `${s}-stu` };
  const hw = (n: number) => `${s}-hw${n}`, sub = (n: number) => `${s}-sub${n}`;
  let prisma: any, revoker: any;
  let POST: (req: Request) => Promise<Response>;
  const grade = (submissionId: string, teacherScore: number) =>
    POST(new Request("http://localhost/api/homework/grade", { method: "POST", body: JSON.stringify({ submissionId, teacherScore, expectedTeacherScore: null, expectedRevision: null, seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: null }) }) }));
  const officialAudits = (submissionId: string) =>
    prisma.auditLog.count({ where: { action: "homework.grade.official", details: { path: ["submissionId"], equals: submissionId } } });
  const refusalAudits = () => prisma.auditLog.count({ where: { action: "records.legacy_write.refused", schoolId: ids.school } });
  const setTeacher = (teacherId: string) => prisma.class.update({ where: { id: ids.cls }, data: { teacherId } });
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    ({ POST } = await import("@/app/api/homework/grade/route"));
    const { PrismaClient } = await import("@prisma/client");
    // A second, independent connection for the concurrent revoker (the app client has exactly one).
    revoker = new PrismaClient({ datasources: { db: { url: `${base}${base.includes("?") ? "&" : "?"}connection_limit=1` } } });
    await prisma.school.create({ data: { id: ids.school, name: `Synthetic ${s}` } });
    for (const [id, role] of [[ids.teacher, "TEACHER"], [ids.other, "TEACHER"], [ids.studentUser, "STUDENT"]] as const)
      await prisma.user.create({ data: { id, email: `${id}@synthetic.invalid`, role, schoolId: ids.school } });
    await prisma.student.create({ data: { id: ids.student, userId: ids.studentUser } });
    await prisma.class.create({ data: { id: ids.cls, schoolId: ids.school, name: "Synthetic Grade 4", subject: "MATH", teacherId: ids.teacher } });
    for (let n = 1; n <= 5; n++) {
      await prisma.homework.create({ data: { id: hw(n), classId: ids.cls, title: `Synthetic ${hw(n)}`, createdById: ids.teacher } });
      await prisma.homeworkSubmission.create({ data: { submittedAt: new Date("2026-11-05T10:00:00.000Z"), id: sub(n), homeworkId: hw(n), studentId: ids.student, aiScore: 90 } });
    }
    h.actor = { id: ids.teacher, role: "TEACHER", schoolId: ids.school };
    vi.stubEnv("DEMO_SCHOOL_IDS", "");
  }, 120_000);
  afterAll(async () => { vi.unstubAllEnvs(); await revoker?.$disconnect(); });

  it("legitimate class teacher at pool 1: 200, one official audit, Grade written", async () => {
    const res = await grade(sub(1), 80);
    expect(res.status).toBe(200);
    expect(await officialAudits(sub(1))).toBe(1);
    expect(await prisma.grade.count({ where: { classId: ids.cls, studentId: ids.student } })).toBe(1);
  });

  it("authority revoked before the transaction reads it: 403, no mark, no Grade change, no official audit", async () => {
    const before = await prisma.grade.findFirst({ where: { classId: ids.cls, studentId: ids.student } });
    await setTeacher(ids.other);
    try {
      const res = await grade(sub(2), 40);
      expect(res.status).toBe(403);
      expect((await prisma.homeworkSubmission.findUnique({ where: { id: sub(2) } })).teacherScore).toBeNull();
      expect(await officialAudits(sub(2))).toBe(0);
      expect(await prisma.grade.findFirst({ where: { classId: ids.cls, studentId: ids.student } })).toEqual(before);
    } finally { await setTeacher(ids.teacher); }
  });

  it("revocation race: a concurrent Class.teacherId change cannot commit while the authorized grade transaction is open", async () => {
    let revokedAt = 0, pauseEnded = 0, pending: Promise<void> = Promise.resolve();
    h.pauseBeforeOfficialAudit = async () => {
      pending = revoker.$executeRawUnsafe(`UPDATE "Class" SET "teacherId" = $1 WHERE "id" = $2`, ids.other, ids.cls).then(() => { revokedAt = performance.now(); });
      await Promise.race([pending, sleep(1_500)]);
      pauseEnded = performance.now();
    };
    try {
      const res = await grade(sub(3), 70);
      await pending;
      expect(h.pauseBeforeOfficialAudit).toBeNull(); // the pause point (after the locked authority reads) was reached
      expect(res.status).toBe(200);
      expect(revokedAt > 0 && revokedAt <= pauseEnded, "the revocation committed while the authorized grade transaction was open").toBe(false);
      expect(revokedAt).toBeGreaterThan(0); // it did commit, afterwards
      // The revocation is now in effect: the same teacher is refused.
      expect((await grade(sub(4), 60)).status).toBe(403);
    } finally { await setTeacher(ids.teacher); }
  }, 60_000);

  it("FD-2: a governed demo school gets 409 RECORDS_V2_GOVERNED with exactly one refusal audit and no official write", async () => {
    vi.stubEnv("DEMO_SCHOOL_IDS", ids.school);
    try {
      const before = await refusalAudits();
      const res = await grade(sub(5), 50);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "RECORDS_V2_GOVERNED" });
      expect(await refusalAudits()).toBe(before + 1);
      expect(await officialAudits(sub(5))).toBe(0);
      expect((await prisma.homeworkSubmission.findUnique({ where: { id: sub(5) } })).teacherScore).toBeNull();
    } finally { vi.stubEnv("DEMO_SCHOOL_IDS", ""); }
  });

  it("FD-2: if the refusal audit cannot be written, 503 RECORDS_REFUSAL_AUDIT_UNAVAILABLE and still no write", async () => {
    vi.stubEnv("DEMO_SCHOOL_IDS", ids.school);
    try {
      const before = await refusalAudits();
      h.failNextRefusalAudit = true;
      const res = await grade(sub(5), 50);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ code: "RECORDS_REFUSAL_AUDIT_UNAVAILABLE" });
      expect(h.failNextRefusalAudit).toBe(false);
      expect(await refusalAudits()).toBe(before);
      expect(await officialAudits(sub(5))).toBe(0);
    } finally { vi.stubEnv("DEMO_SCHOOL_IDS", ""); }
  });
});
