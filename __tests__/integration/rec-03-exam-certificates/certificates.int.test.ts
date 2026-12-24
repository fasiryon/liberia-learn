import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "user-A" }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@/lib/serverFlags", () => ({ isExamSystemEnabled: () => true }));
vi.mock("@/lib/intelligence/recordPerformanceEvent", () => ({ recordPerformanceEvent: vi.fn().mockResolvedValue(undefined) }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_03_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec03_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Local only. */ }
if (process.env.LL_REC_03_DB_TEST === "1" && !admitted) throw Error("REC-03 requires own loopback database/pool2");
describe.skipIf(!admitted)("REC-03 native immutable certificate issuance", () => {
  let db: PrismaClient;
  let submit: typeof import("@/app/api/student/exams/[examId]/submit/route").POST;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ POST: submit } = await import("@/app/api/student/exams/[examId]/submit/route"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: `Synthetic ${suffix}` } });
      await db.user.create({ data: { id: `user-${suffix}`, role: "STUDENT", schoolId: "school-A", email: `user-${suffix}@example.invalid` } });
      await db.student.create({ data: { id: `prefix-${suffix}`, userId: `user-${suffix}`, currentGrade: suffix === "A" ? 4 : 9 } });
      await db.exam.create({ data: { id: `exam-prefix-${suffix}`, title: "Synthetic", subject: "MATH", grade: suffix === "A" ? 4 : 9, schoolId: "school-A", createdBy: "synthetic", status: "PUBLISHED", passingScore: 0.5, timeLimit: 60, moeStandards: [] } });
      for (const number of [1, 2]) await db.examQuestion.create({ data: { id: `q-${suffix}-${number}`, examId: `exam-prefix-${suffix}`, prompt: "Synthetic", options: ["correct", "incorrect"], correctIndex: 0, explanation: "Synthetic", moeCode: "" } });
    }
    await db.user.create({ data: { id: "foreign-user", role: "STUDENT", schoolId: "school-B", email: "foreign@example.invalid" } });
    await db.student.create({ data: { id: "foreign-profile", userId: "foreign-user" } });
  });
  beforeEach(async () => {
    h.actor = "user-A"; await db.examCertification.deleteMany(); await db.examAttempt.deleteMany();
    for (const [id, studentId, examId] of [["attempt-primary", "prefix-A", "exam-prefix-A"], ["attempt-secondary", "prefix-B", "exam-prefix-A"], ["attempt-other-exam", "prefix-A", "exam-prefix-B"]])
      await db.examAttempt.create({ data: { id, studentId, examId, answers: [1, -1], score: 0, passed: false, integrityFlags: [], startedAt: new Date(Date.now() - 600000) } });
  });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const send = (attemptId = "attempt-primary", examId = "exam-prefix-A", answers = [0, 0]) => submit(new NextRequest(`http://localhost/api/student/exams/${examId}/submit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ attemptId, answers }) }), { params: { examId } });
  it("learners sharing ID prefixes receive separate certificates and preserve the first score", async () => {
    expect((await send()).status).toBe(200); const first = await db.examCertification.findFirstOrThrow();
    h.actor = "user-B"; expect((await send("attempt-secondary", "exam-prefix-A", [0, 1])).status).toBe(200);
    expect(await db.examCertification.findUniqueOrThrow({ where: { id: first.id } })).toEqual(first);
    const rows = await db.examCertification.findMany(); expect(rows).toHaveLength(2);
    expect(rows.find(row => row.studentId === "prefix-B")?.score).toBe(0.5);
  });
  it("exams sharing ID prefixes preserve distinct Grade4 and Grade9 certificates", async () => {
    expect((await send()).status).toBe(200); const first = await db.examCertification.findFirstOrThrow();
    expect((await send("attempt-other-exam", "exam-prefix-B", [0, 1])).status).toBe(200);
    expect(await db.examCertification.findUniqueOrThrow({ where: { id: first.id } })).toEqual(first);
    expect(await db.examCertification.count()).toBe(2);
  });
  it("a pre-existing legacy certificate is not overwritten by a new prefix collision", async () => {
    const previous = await db.examCertification.create({ data: { studentId: "prefix-B", examId: "exam-prefix-A", subject: "MATH", grade: 9, score: 0.5, certCode: `CERT-${new Date().getUTCFullYear()}-prefix-exam-p` } });
    expect((await send()).status).toBe(200);
    expect(await db.examCertification.findUniqueOrThrow({ where: { id: previous.id } })).toEqual(previous);
    expect(await db.examCertification.count()).toBe(2);
  });
  it("certificate uniqueness failure rolls back the claim, score, answers and submission timestamp", async () => {
    const previous = await db.examCertification.create({ data: { studentId: "prefix-B", examId: "exam-prefix-B", subject: "MATH", grade: 9, score: 0.5, certCode: `CERT-${new Date().getUTCFullYear()}-attempt-primary` } });
    const draft = await db.examAttempt.findUniqueOrThrow({ where: { id: "attempt-primary" } });
    const auditCount = await db.auditLog.count({ where: { action: "exam.submitted" } });
    expect((await send()).status).toBe(409);
    expect(await db.examAttempt.findUniqueOrThrow({ where: { id: draft.id } })).toEqual(draft);
    expect(await db.examCertification.findUniqueOrThrow({ where: { id: previous.id } })).toEqual(previous);
    expect(await db.auditLog.count({ where: { action: "exam.submitted" } })).toBe(auditCount);
  });
  it("a learner cannot submit another school's learner attempt", async () => {
    h.actor = "foreign-user"; expect((await send()).status).toBe(404);
    expect(await db.examCertification.count()).toBe(0); expect((await db.examAttempt.findUniqueOrThrow({ where: { id: "attempt-primary" } })).submittedAt).toBeNull();
  });
  it("failed grading creates no certificate", async () => {
    expect((await send("attempt-primary", "exam-prefix-A", [1, 1])).status).toBe(200);
    expect(await db.examCertification.count()).toBe(0);
  });
  it("a second submission cannot replace the issued certificate", async () => {
    expect((await send()).status).toBe(200); const first = await db.examCertification.findFirstOrThrow();
    expect((await send("attempt-primary", "exam-prefix-A", [0, 1])).status).toBe(409);
    expect(await db.examCertification.findUniqueOrThrow({ where: { id: first.id } })).toEqual(first);
  });
  it("concurrent submissions issue exactly one certificate using native transactions", async () => {
    const results = await Promise.all([send(), send()]); expect(results.map(row => row.status).sort()).toEqual([200, 409]);
    expect(await db.examCertification.count()).toBe(1);
    expect((await db.examAttempt.findUniqueOrThrow({ where: { id: "attempt-primary" } })).submittedAt).not.toBeNull();
  });
});
