import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "learner-A", html: [] as string[] }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@vercel/blob", () => ({ put: vi.fn(async (_path: string, body: Buffer) => {
  h.html.push(body.toString("utf8")); return { url: "https://example.invalid/synthetic-transcript" };
}) }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_02_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec02_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1"; } catch { /* Local only. */ }
if (process.env.LL_REC_02_DB_TEST === "1" && !admitted) throw Error("REC-02 requires its own loopback database");
describe.skipIf(!admitted)("REC-02 transcript identity namespaces", () => {
  let db: PrismaClient;
  let self: typeof import("@/app/api/student/portfolio/generate/route").POST;
  let bulk: typeof import("@/app/api/admin/credentials/bulk-generate/route").POST;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db"));
    ({ POST: self } = await import("@/app/api/student/portfolio/generate/route"));
    ({ POST: bulk } = await import("@/app/api/admin/credentials/bulk-generate/route"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: `Synthetic ${suffix}` } });
      await db.user.create({ data: { id: `admin-${suffix}`, role: "ADMIN", schoolId: `school-${suffix}`, email: `admin-${suffix}@example.invalid` } });
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `admin-${suffix}`, name: suffix === "A" ? "Mathematics" : "Foreign class", subject: "MATH" } });
    }
    for (const [id, school, profile, grade] of [["learner-A", "A", "profile-A", 4], ["learner-B", "A", "profile-B", 9], ["learner-C", "B", "profile-C", 9], ["decoy-user", "B", "learner-A", 9]] as const) {
      await db.user.create({ data: { id, role: "STUDENT", schoolId: `school-${school}`, name: id, email: `${id}@example.invalid` } });
      await db.student.create({ data: { id: profile, userId: id, currentGrade: grade } });
    }
    for (const [id, classId] of [["math-1", "class-A"], ["math-2", "class-A"], ["old", "class-A"], ["provisional", "class-A"], ["foreign", "class-B"]])
      await db.assignment.create({ data: { id, title: "Synthetic", classId } });
    for (const [assignmentId, studentId, score] of [["math-1", "profile-A", 80], ["math-2", "profile-A", 100], ["math-1", "profile-B", 40], ["foreign", "profile-C", 70], ["foreign", "learner-A", 5], ["foreign", "profile-A", 1]] as const)
      await db.assignmentSubmission.create({ data: { assignmentId, studentId, score, gradedAt: new Date(), teacherApproved: true } });
    await db.assignmentSubmission.create({ data: { assignmentId: "provisional", studentId: "profile-A", aiGrade: 100, aiGradedAt: new Date() } });
    await db.assignmentSubmission.create({ data: { assignmentId: "old", studentId: "profile-A", score: 2, gradedAt: new Date(2001, 0, 1) } });
    await db.curriculumContent.create({ data: { contentId: "synthetic-rec02", grade: 4, subject: "MATH", contentType: "lesson", status: "draft", version: "test-only", payload: {} } });
    await db.scheduledWork.create({ data: { id: "work", contentId: "synthetic-rec02", classId: "class-A", createdById: "admin-A", scheduledDate: new Date() } });
    await db.studentProgress.create({ data: { studentId: "learner-A", scheduledWorkId: "work", completedAt: new Date() } });
    await db.user.create({ data: { id: "guardian", role: "GUARDIAN", schoolId: "school-A", email: "guardian@example.invalid" } });
    await db.studentGuardian.create({ data: { guardianId: "guardian", studentId: "profile-A" } });
  });
  beforeEach(async () => { h.actor = "learner-A"; h.html = []; await db.portfolioCredential.deleteMany(); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const request = (body = {}) => new NextRequest("http://localhost/api/student/portfolio/generate", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  it("Grade4 self scores use Student.id, excluding foreign, old and provisional evidence", async () => {
    const response = await self(request()); expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ avgScore: 90, lessonsComplete: 1 });
    expect(await db.portfolioCredential.findFirstOrThrow()).toMatchObject({ studentId: "learner-A", avgScore: 90, grade: "Grade 4", lessonsComplete: 1 });
    expect(h.html[0]).toContain("Mathematics"); expect(h.html[0]).toContain("90%"); expect(h.html[0]).not.toContain("Foreign class");
  });
  it("Grade9 self receives its own official score", async () => {
    h.actor = "learner-B"; const response = await self(request()); expect((await response.json()).avgScore).toBe(40);
    expect(await db.portfolioCredential.findFirstOrThrow()).toMatchObject({ studentId: "learner-B", avgScore: 40, grade: "Grade 9" });
  });
  it("bulk uses profile identity for scores while preserving User identity for credentials/progress", async () => {
    h.actor = "admin-A"; expect(await (await bulk(request())).json()).toMatchObject({ generated: 2, failed: [], total: 2 });
    const rows = await db.portfolioCredential.findMany({ orderBy: { studentId: "asc" } });
    expect(rows.map(row => [row.studentId, row.avgScore, row.lessonsComplete])).toEqual([["learner-A", 90, 1], ["learner-B", 40, 0]]);
  });
  it("linked guardian receives the correct learner's grades", async () => {
    h.actor = "guardian"; expect((await (await self(request({ studentId: "learner-A" }))).json()).avgScore).toBe(90);
  });
  it("unlinked guardian cannot generate foreign-school evidence", async () => {
    h.actor = "guardian"; expect((await self(request({ studentId: "learner-C" }))).status).toBe(403); expect(await db.portfolioCredential.count()).toBe(0);
  });
  it("self request cannot select a foreign account or school", async () => {
    const response = await self(request({ studentId: "learner-C", schoolId: "school-B" })); expect((await response.json()).avgScore).toBe(90);
    expect((await db.portfolioCredential.findFirstOrThrow()).studentId).toBe("learner-A");
  });
  it("foreign administrator sees only its learners and their own grades", async () => {
    h.actor = "admin-B"; expect(await (await bulk(request())).json()).toMatchObject({ generated: 2, failed: [], total: 2 });
    const rows = await db.portfolioCredential.findMany({ orderBy: { studentId: "asc" } });
    expect(rows.map(row => [row.studentId, row.avgScore])).toEqual([["decoy-user", 5], ["learner-C", 70]]);
  });
  it("removing official grades leaves AI proposals provisional and score zero", async () => {
    await db.assignmentSubmission.deleteMany({ where: { studentId: "profile-A", score: { not: null } } });
    const response = await self(request()); expect((await response.json()).avgScore).toBe(0);
    expect((await db.portfolioCredential.findFirstOrThrow()).avgScore).toBe(0);
  });
});
