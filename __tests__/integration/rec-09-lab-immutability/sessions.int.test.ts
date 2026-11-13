import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A", analyze: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@/lib/serverFlags", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/serverFlags")>(), isVirtualLabsEnabled: () => true }));
vi.mock("@/lib/ai/lab/labAnalyzer", () => ({ analyzeLabSession: h.analyze }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_09_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec09_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Local only. */ }
if (process.env.LL_REC_09_DB_TEST === "1" && !admitted) throw Error("REC-09 requires own loopback database/pool2");
describe.skipIf(!admitted)("REC-09 native completed practical immutability", () => {
  let db: PrismaClient;
  let post: typeof import("@/app/api/student/labs/[labId]/session/route").POST;
  let sessionId: string; let labId = "rec09-practical-A";
  const analysis = { status: "ANALYZED", suggestedScore: 90, withheldReason: null, scoreProvenance: { scorer: "AI_MODEL", status: "PROVISIONAL", model: "synthetic-no-provider" }, observationFeedback: "Synthetic observations feedback", conclusionFeedback: "Synthetic conclusions feedback", whatWentWell: ["Synthetic evidence"], areasToImprove: ["Synthetic improvement"], connectionToStandard: "Synthetic connection only", teacherNote: "Synthetic teacher review required" };
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); })); vi.stubEnv("UPSTASH_REDIS_REST_URL", ""); vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    ({ prisma: db } = await import("@/lib/db")); ({ POST: post } = await import("@/app/api/student/labs/[labId]/session/route"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: `Synthetic ${suffix}` } });
      await db.user.create({ data: { id: `teacher-${suffix}`, role: "TEACHER", schoolId: `school-${suffix}`, email: `teacher-${suffix}@example.invalid` } });
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${suffix}`, email: `student-${suffix}@example.invalid` } });
      await db.student.create({ data: { id: `profile-${suffix}`, userId: `student-${suffix}`, currentGrade: suffix === "A" ? 4 : 9 } });
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `teacher-${suffix}`, name: "Synthetic", subject: "SCIENCE", gradeLevel: suffix === "A" ? 4 : 9 } });
      await db.curriculumContent.create({ data: { contentId: `content-${suffix}`, subject: "SCIENCE", grade: suffix === "A" ? 4 : 9, contentType: "lesson", status: "published", version: "synthetic-only", payload: {} } });
      await db.scheduledWork.create({ data: { id: `work-${suffix}`, contentId: `content-${suffix}`, classId: `class-${suffix}`, createdById: `teacher-${suffix}`, scheduledDate: new Date() } });
      await db.virtualLab.create({ data: { labId: `rec09-practical-${suffix}`, title: "Synthetic practical", description: "Synthetic", subject: "SCIENCE", grade: suffix === "A" ? 4 : 9, gradeBand: suffix === "A" ? "G4_6" : "G7_9", labType: "guided_walkthrough", moeStandardCodes: [], primaryContentIds: [], triggerStandardCodes: [], estimatedMinutes: 5, difficulty: "standard", equipmentList: [], payload: { procedure: [{ instruction: "Observe synthetic fixture" }] }, status: "published", schoolId: `school-${suffix}` } });
    }
  });
  const newSession = async (suffix = "A", studentId = `student-${suffix}`) => (await db.labSession.create({ data: { labId: `rec09-practical-${suffix}`, studentId, schoolId: `school-${suffix}`, scheduledWorkId: `work-${suffix}`, observations: { original: true }, conclusions: "Original draft", startedAt: new Date(2026, 0, 1) } })).id;
  beforeEach(async () => {
    h.actor = "student-A"; labId = "rec09-practical-A"; h.analyze.mockReset().mockResolvedValue(analysis);
    for (const suffix of ["A", "B"]) await db.enrollment.upsert({ where: { studentId_classId: { studentId: `profile-${suffix}`, classId: `class-${suffix}` } }, create: { studentId: `profile-${suffix}`, classId: `class-${suffix}` }, update: {} });
    await db.virtualLab.update({ where: { labId }, data: { status: "published" } }); sessionId = await newSession();
  });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const send = (submit = true) => post(new NextRequest(`http://localhost/api/student/labs/${labId}/session`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, ...(submit ? { observations: { revised: true }, conclusions: "Revised conclusion" } : {}) }) }), { params: { labId } });
  const row = () => db.labSession.findUniqueOrThrow({ where: { id: sessionId } });
  it("completed work awaiting review cannot be resubmitted or spend another analysis", async () => {
    await db.labSession.update({ where: { id: sessionId }, data: { completedAt: new Date() } }); const before = await row();
    expect((await send()).status).toBe(409); expect(await row()).toEqual(before); expect(h.analyze).not.toHaveBeenCalled();
  });
  it("teacher-reviewed zero scores and evidence remain immutable", async () => {
    await db.labSession.update({ where: { id: sessionId }, data: { completedAt: new Date(), score: 0, teacherFeedback: "Teacher reviewed this evidence" } }); const before = await row();
    expect((await send()).status).toBe(409); expect(await row()).toEqual(before); expect(h.analyze).not.toHaveBeenCalled();
  });
  it("a partially recorded human score is never cleared by the student POST", async () => {
    await db.labSession.update({ where: { id: sessionId }, data: { score: 80 } }); const before = await row();
    expect((await send()).status).toBe(409); expect(await row()).toEqual(before); expect(h.analyze).not.toHaveBeenCalled();
  });
  it("legitimate Grade4 completion retains the AI result as provisional only with durable audit", async () => {
    expect((await send()).status).toBe(200); expect(await row()).toMatchObject({ observations: { revised: true }, conclusions: "Revised conclusion", score: null, teacherFeedback: null, masteryUpdated: false, aiAnalysis: { status: "ANALYZED", suggestedScore: 90, scoreProvenance: { status: "PROVISIONAL" } } });
    expect((await row()).completedAt).not.toBeNull(); expect(await db.auditLog.count({ where: { action: "lab.session.complete", resourceId: sessionId } })).toBe(1);
  });
  it("reading a completed session remains allowed without analysis or writes", async () => {
    await db.labSession.update({ where: { id: sessionId }, data: { completedAt: new Date() } }); const before = await row();
    expect((await send(false)).status).toBe(200); expect(await row()).toEqual(before); expect(h.analyze).not.toHaveBeenCalled();
  });
  it("a foreign-school learner cannot mutate the assigned session", async () => {
    h.actor = "student-B"; const before = await row(); expect((await send()).status).toBe(404); expect(await row()).toEqual(before); expect(h.analyze).not.toHaveBeenCalled();
  });
  it("revoked enrollment refuses before analysis", async () => {
    await db.enrollment.deleteMany({ where: { studentId: "profile-A" } }); const before = await row(); expect((await send()).status).toBe(404); expect(await row()).toEqual(before); expect(h.analyze).not.toHaveBeenCalled();
  });
  it("a human review completed during analysis cannot be overwritten by its late result", async () => {
    let release!: (value: typeof analysis) => void; h.analyze.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })); const pending = send();
    await vi.waitFor(() => expect(h.analyze).toHaveBeenCalledTimes(1));
    const reviewed = await db.labSession.update({ where: { id: sessionId }, data: { completedAt: new Date(), score: 75, teacherFeedback: "Independent teacher review" } });
    release(analysis); expect((await pending).status).toBe(409); expect(await row()).toEqual(reviewed);
  });
  it("a completion audit failure rolls back the observations and provisional analysis", async () => {
    const before = await row(); await db.$executeRawUnsafe('CREATE FUNCTION rec09_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = \'lab.session.complete\' THEN RAISE EXCEPTION \'synthetic audit refusal\'; END IF; RETURN NEW; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec09_audit_failure BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION rec09_refuse_audit()');
    try { expect((await send()).status).toBe(500); expect(await row()).toEqual(before); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec09_audit_failure ON "AuditLog"'); await db.$executeRawUnsafe('DROP FUNCTION rec09_refuse_audit()'); }
  });
  it("the existing student AI quota refuses before provider work and persistence", async () => {
    const actor = "quota-student"; await db.user.create({ data: { id: actor, email: "quota@example.invalid", role: "STUDENT", schoolId: "school-A" } }); await db.student.create({ data: { id: "quota-profile", userId: actor, currentGrade: 4 } }); await db.enrollment.create({ data: { studentId: "quota-profile", classId: "class-A" } });
    h.actor = actor; sessionId = await newSession("A", actor);
    const { checkAiRateLimit } = await import("@/lib/ai/rateLimitGuard"); const { RATE_LIMIT_POLICIES } = await import("@/lib/rateLimit");
    for (let index = 0; index < RATE_LIMIT_POLICIES.AI_HEAVY.student; index++) await checkAiRateLimit({ userId: actor, role: "STUDENT", schoolId: "school-A", endpoint: "/api/student/labs/session/analysis" });
    const before = await row(); const response = await send(); expect(response.status).toBe(429); expect(response.headers.get("Retry-After")).not.toBeNull(); expect(h.analyze).not.toHaveBeenCalled(); expect(await row()).toEqual(before);
  });
  it("Grade9 own-school completion still creates no official grade or mastery record", async () => {
    h.actor = "student-B"; labId = "rec09-practical-B"; sessionId = await newSession("B"); expect((await send()).status).toBe(200); expect((await row()).score).toBeNull(); expect(await db.grade.count()).toBe(0); expect(await db.studentMasteryProfile.count()).toBe(0);
  });
  it("an unavailable provider leaves the student's draft untouched", async () => {
    h.analyze.mockRejectedValueOnce(Error("Synthetic provider unavailable")); const before = await row(); expect((await send()).status).toBe(500); expect(await row()).toEqual(before);
  });
  it("enrollment revoked during analysis denies the late completion", async () => {
    let release!: (value: typeof analysis) => void; h.analyze.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })); const before = await row(); const pending = send();
    await vi.waitFor(() => expect(h.analyze).toHaveBeenCalledTimes(1)); await db.enrollment.deleteMany({ where: { studentId: "profile-A" } }); release(analysis); expect((await pending).status).toBe(404); expect(await row()).toEqual(before);
  });
  it("unpublished runtime during analysis denies the late completion", async () => {
    let release!: (value: typeof analysis) => void; h.analyze.mockImplementationOnce(() => new Promise(resolve => { release = resolve; })); const before = await row(); const pending = send();
    await vi.waitFor(() => expect(h.analyze).toHaveBeenCalledTimes(1)); await db.virtualLab.update({ where: { labId }, data: { status: "draft" } }); release(analysis); expect((await pending).status).toBe(404); expect(await row()).toEqual(before);
  });
  it("concurrent completions commit one immutable session and one audit", async () => {
    const responses = await Promise.all([send(), send()]); expect(responses.map(response => response.status).sort()).toEqual([200, 409]);
    expect(await db.auditLog.count({ where: { action: "lab.session.complete", resourceId: sessionId } })).toBe(1);
  });
});
