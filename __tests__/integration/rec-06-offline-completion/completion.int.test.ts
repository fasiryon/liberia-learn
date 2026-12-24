import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A", notify: vi.fn().mockResolvedValue(undefined), streak: vi.fn().mockResolvedValue(undefined), actions: vi.fn().mockResolvedValue(undefined), award: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@/lib/metrics/events", () => ({ recordMetricEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/lesson-notifications", () => ({ notifyLessonCompletion: h.notify }));
vi.mock("@/lib/gamification/streakService", () => ({ updateStreak: h.streak }));
vi.mock("@/lib/intelligence/actionEngine", () => ({ resolveActionsOnLessonComplete: h.actions }));
vi.mock("@/lib/certificates/autoAwardCertificate", () => ({ checkAndAwardCertificate: h.award }));
// No invented mastery mapping: this synthetic lesson deliberately has no strand.
vi.mock("@/lib/mastery/resolveStrand", () => ({ resolveMasteryStrandForLesson: vi.fn().mockResolvedValue(null) }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_06_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec06_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Local only. */ }
if (process.env.LL_REC_06_DB_TEST === "1" && !admitted) throw Error("REC-06 requires own loopback database/pool2");
describe.skipIf(!admitted)("REC-06 canonical offline completion persistence", () => {
  let db: PrismaClient;
  let sync: typeof import("@/app/api/student/sync/route").POST;
  let complete: typeof import("@/lib/student/completeScheduledLesson").completeScheduledLesson;
  let work: string;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ POST: sync } = await import("@/app/api/student/sync/route")); ({ completeScheduledLesson: complete } = await import("@/lib/student/completeScheduledLesson"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: `Synthetic ${suffix}` } });
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${suffix}`, email: `student-${suffix}@example.invalid` } });
      await db.student.create({ data: { id: `profile-${suffix}`, userId: `student-${suffix}`, currentGrade: suffix === "A" ? 4 : 9 } });
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `student-${suffix}`, name: "Synthetic", subject: "MATH" } });
      await db.enrollment.create({ data: { studentId: `profile-${suffix}`, classId: `class-${suffix}` } });
    }
    await db.class.create({ data: { id: "unassigned", schoolId: "school-A", teacherId: "student-A", name: "Synthetic unassigned", subject: "MATH" } });
    await db.curriculumContent.create({ data: { contentId: "rec06-content", grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "synthetic-only", payload: {}, deliveryProfile: { exitTicket: { questions: [{ correctAnswer: 0 }, { correctAnswer: 1 }] } } } });
  });
  const createWork = async (classId = "class-A") => (await db.scheduledWork.create({ data: { contentId: "rec06-content", classId, createdById: "student-A", scheduledDate: new Date() } })).id;
  beforeEach(async () => { h.actor = "student-A"; vi.clearAllMocks(); work = await createWork(); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const send = async (options: { work?: string; answers?: { questionIndex: number; answer: number }[]; time?: string; version?: string } = {}) => {
    const operationId = randomUUID(); const time = options.time ?? "2001-01-01T00:00:00.000Z";
    const operation = { protocolVersion: 1, operationId, learnerId: h.actor, schoolId: h.actor === "student-A" ? "school-A" : "school-B", resourceType: "lesson_progress", resourceId: options.work ?? work, contentId: "rec06-content", contentVersion: options.version ?? "synthetic-only", contentHash: null, manifestSequence: null, operationType: "progress.complete", payload: { exitTicketAnswers: options.answers ?? [{ questionIndex: 0, answer: 0 }, { questionIndex: 1, answer: 0 }] }, clientCreatedAt: time, baseServerVersion: null, idempotencyKey: operationId, dependencyIds: [] };
    const response = await sync(new NextRequest("http://localhost/api/student/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ protocolVersion: 1, items: [operation] }) }));
    expect(response.status).toBe(200); return response.json();
  };
  const progress = () => db.studentProgress.findUniqueOrThrow({ where: { studentId_scheduledWorkId: { studentId: h.actor, scheduledWorkId: work } } });
  it("server scores exit tickets, records server time and claims canonical effects", async () => {
    const before = Date.now(); expect((await send()).synced).toBe(1); const saved = await progress();
    expect(saved.exitTicketScore).toBe(50); expect(saved.completedAt!.getTime()).toBeGreaterThanOrEqual(before);
    for (const field of ["masteryEffectAt", "progressionEffectAt", "streakEffectAt", "guardianNotifiedAt"] as const) expect(saved[field]).not.toBeNull();
    expect(h.notify).toHaveBeenCalledTimes(1); expect(h.streak).toHaveBeenCalledTimes(1); expect(h.actions).toHaveBeenCalledTimes(1); expect(h.award).toHaveBeenCalledTimes(1);
    expect(await db.auditLog.count({ where: { action: "lesson.completed", resourceId: work } })).toBe(1);
    expect(await db.studentMasteryProfile.count()).toBe(0);
  });
  it("a later offline operation cannot rewrite the first completion or its score", async () => {
    await send(); const first = await progress(); expect((await send({ time: "2050-01-01T00:00:00.000Z", answers: [{ questionIndex: 0, answer: 0 }, { questionIndex: 1, answer: 1 }] })).synced).toBe(1);
    expect(await progress()).toEqual(first); expect(h.notify).toHaveBeenCalledTimes(1);
  });
  it("simultaneous offline completions preserve one canonical score and one effect claim", async () => {
    const results = await Promise.all([send(), send()]); expect(results.every(result => result.synced === 1)).toBe(true);
    expect((await progress()).exitTicketScore).toBe(50); expect(h.notify).toHaveBeenCalledTimes(1); expect(h.streak).toHaveBeenCalledTimes(1);
    expect(await db.auditLog.count({ where: { action: "lesson.completed", resourceId: work } })).toBe(1);
  });
  it("a foreign-school work item is refused without completion", async () => {
    const target = await createWork("class-B"); const result = await send({ work: target }); expect(result.results[0].status).toBe("rejected"); expect(await db.studentProgress.count({ where: { scheduledWorkId: target } })).toBe(0);
  });
  it("a same-school unassigned class is refused without completion", async () => {
    const target = await createWork("unassigned"); const result = await send({ work: target }); expect(result.results[0].status).toBe("rejected"); expect(await db.studentProgress.count({ where: { scheduledWorkId: target } })).toBe(0);
  });
  it("pinned or partial bundle work remains blocked", async () => {
    await db.scheduledWork.update({ where: { id: work }, data: { bundleId: "synthetic-pinned" } }); expect((await send()).results[0].status).toBe("rejected"); expect(await db.studentProgress.count({ where: { scheduledWorkId: work } })).toBe(0);
  });
  it("a mismatched content version remains a conflict", async () => {
    expect((await send({ version: "different" })).results[0].status).toBe("conflict"); expect(await db.studentProgress.count({ where: { scheduledWorkId: work } })).toBe(0);
  });
  it("offline replay preserves an existing online canonical completion", async () => {
    await complete({ user: { id: h.actor, schoolId: "school-A" }, scheduledWorkId: work, exitTicketAnswers: [{ questionIndex: 0, answer: 0 }, { questionIndex: 1, answer: 1 }] });
    const first = await progress(); expect((await send()).synced).toBe(1); expect(await progress()).toEqual(first); expect(h.notify).toHaveBeenCalledTimes(1);
  });
  it("Grade9 learner uses the same canonical service within its own school", async () => {
    h.actor = "student-B"; work = await createWork("class-B"); expect((await send()).synced).toBe(1); expect(await progress()).toMatchObject({ studentId: "student-B", exitTicketScore: 50 });
    expect(await db.grade.count()).toBe(0); expect(await db.examAttempt.count()).toBe(0);
  });
});
