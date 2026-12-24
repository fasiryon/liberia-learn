import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";

const h = vi.hoisted(() => ({ actor: "learner-A", html: [] as string[] }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db");
  const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 });
  return user;
} }));
vi.mock("@vercel/blob", () => ({ put: vi.fn(async (_path: string, body: Buffer) => {
  h.html.push(body.toString("utf8"));
  return { url: "https://example.invalid/synthetic-transcript" };
}) }));

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_REC_01_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec01_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1";
} catch { /* Native loopback only. */ }
if (process.env.LL_REC_01_DB_TEST === "1" && !admitted) throw Error("REC-01 requires its own loopback database");

describe.skipIf(!admitted)("REC-01 persisted learner attendance", () => {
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
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `admin-${suffix}`, name: "Synthetic", subject: "MATH" } });
    }
    for (const [suffix, school, grade] of [["A", "A", 4], ["B", "A", 9], ["C", "B", 9]] as const) {
      await db.user.create({ data: { id: `learner-${suffix}`, role: "STUDENT", schoolId: `school-${school}`, name: `Synthetic learner ${suffix}`, email: `learner-${suffix}@example.invalid` } });
      await db.student.create({ data: { id: `profile-${suffix}`, userId: `learner-${suffix}`, currentGrade: grade } });
      await db.attendance.create({ data: { studentId: `profile-${suffix}`, classId: `class-${school}`, schoolId: `school-${school}`, markedById: `admin-${school}`, date: new Date(), status: suffix === "A" ? "PRESENT" : "ABSENT" } });
    }
    // A valid FK with a mismatched school must not contaminate learner A's transcript.
    await db.attendance.create({ data: { studentId: "profile-A", classId: "class-B", schoolId: "school-B", markedById: "admin-B", date: new Date(), status: "ABSENT" } });
    await db.user.create({ data: { id: "guardian", role: "GUARDIAN", schoolId: "school-A", email: "guardian@example.invalid" } });
    await db.studentGuardian.create({ data: { guardianId: "guardian", studentId: "profile-A" } });
  });
  beforeEach(async () => { h.actor = "learner-A"; h.html = []; await db.portfolioCredential.deleteMany(); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const request = (body = {}) => new NextRequest("http://localhost/api/student/portfolio/generate", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
  it.each([["A", 100, "Grade 4"], ["B", 0, "Grade 9"]] as const)("self %s persists only that learner's attendance", async (suffix, attendance, grade) => {
    h.actor = `learner-${suffix}`;
    const response = await self(request()); expect(response.status).toBe(200);
    expect((await response.json()).attendance).toBe(attendance);
    const saved = await db.portfolioCredential.findFirstOrThrow();
    expect(saved).toMatchObject({ studentId: h.actor, attendance, grade });
    expect(h.html).toHaveLength(1); expect(h.html[0]).toContain(`Synthetic learner ${suffix}`);
  });
  it("school A bulk persists different attendance for its two learners", async () => {
    h.actor = "admin-A"; const response = await bulk(request());
    expect(await response.json()).toMatchObject({ generated: 2, failed: [], total: 2 });
    const rows = await db.portfolioCredential.findMany({ orderBy: { studentId: "asc" } });
    expect(rows.map(row => [row.studentId, row.attendance])).toEqual([["learner-A", 100], ["learner-B", 0]]);
  });
  it("linked guardian receives the linked learner's attendance", async () => {
    h.actor = "guardian"; const response = await self(request({ studentId: "learner-A" }));
    expect(response.status).toBe(200); expect((await response.json()).attendance).toBe(100);
  });
  it("unlinked foreign-school learner cannot be requested by guardian", async () => {
    h.actor = "guardian"; expect((await self(request({ studentId: "learner-C" }))).status).toBe(403);
    expect(await db.portfolioCredential.count()).toBe(0); expect(h.html).toHaveLength(0);
  });
  it("student cannot select another learner through request data", async () => {
    const response = await self(request({ studentId: "learner-C", schoolId: "school-B" }));
    expect(response.status).toBe(200); expect((await response.json()).attendance).toBe(100);
    expect((await db.portfolioCredential.findFirstOrThrow()).studentId).toBe("learner-A");
  });
  it("foreign administrator bulk writes only its own learner", async () => {
    h.actor = "admin-B"; expect(await (await bulk(request())).json()).toMatchObject({ generated: 1, failed: [], total: 1 });
    expect((await db.portfolioCredential.findMany()).map(row => row.studentId)).toEqual(["learner-C"]);
  });
  it("a learner with no attendance has zero rather than another learner's percentage", async () => {
    await db.attendance.deleteMany({ where: { studentId: "profile-B" } }); h.actor = "learner-B";
    const response = await self(request()); expect((await response.json()).attendance).toBe(0);
  });
  it("a missing Student profile refuses self generation without a fabricated transcript", async () => {
    await db.user.create({ data: { id: "missing-profile", role: "STUDENT", schoolId: "school-A", email: "missing-profile@example.invalid" } });
    h.actor = "missing-profile"; const response = await self(request());
    expect(response.status).toBe(404); expect(await db.portfolioCredential.count()).toBe(0); expect(h.html).toHaveLength(0);
  });
  it("bulk reports a missing profile as failed while preserving valid learners", async () => {
    h.actor = "admin-A"; const response = await bulk(request());
    expect(await response.json()).toMatchObject({ generated: 2, failed: ["missing-profile"], total: 3 });
    expect(await db.portfolioCredential.count({ where: { studentId: "missing-profile" } })).toBe(0);
  });
});
