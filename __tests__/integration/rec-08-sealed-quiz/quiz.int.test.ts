import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A", gap: vi.fn().mockResolvedValue({ missedConcepts: [] }), tasks: [] as Promise<unknown>[] }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
vi.mock("@/lib/ai/lessonQuiz", () => ({ generateLessonGapAnalysis: h.gap }));
vi.mock("@/lib/certificates/certificateService", () => ({ awardLessonQuizCertificates: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/intelligence/actionEngine", () => ({ resolveActionsOnQuizPass: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/intelligence/misconceptions", () => ({ tagMisconception: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/intelligence/recordPerformanceEvent", () => ({ recordPerformanceEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/adaptive/updateMastery", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/adaptive/updateMastery")>();
  return { ...actual, recordAnswer: (...args: Parameters<typeof actual.recordAnswer>) => {
    const task = actual.recordAnswer(...args); h.tasks.push(task); return task;
  } };
});
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_08_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec08_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Native loopback only. */ }
if (process.env.LL_REC_08_DB_TEST === "1" && !admitted) throw Error("REC-08 requires own loopback database/pool2");
describe.skipIf(!admitted)("REC-08 durable sealed quiz consumption", () => {
  let db: PrismaClient;
  let submit: typeof import("@/app/api/student/lessons/[id]/quiz/submit/route").POST;
  let seal: typeof import("@/lib/grading/lessonQuizSession").sealLessonQuizSession;
  let work: string; let quizId: string; let token: string;
  const questions = Array.from({ length: 5 }, (_, index) => ({ id: `q-${index}`, question: `Synthetic ${index}`, options: ["Correct", "Incorrect"], correctIndex: 0, explanation: "Synthetic explanation" }));
  const answers = questions.map(question => ({ questionId: question.id, selectedIndex: 0 }));
  const drain = async () => {
    let consumed = 0;
    while (consumed < h.tasks.length) { const batch = h.tasks.slice(consumed); consumed += batch.length; await Promise.allSettled(batch); await new Promise(resolve => setTimeout(resolve, 0)); }
  };
  beforeAll(async () => {
    vi.stubEnv("NEXTAUTH_SECRET", randomUUID()); vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ POST: submit } = await import("@/app/api/student/lessons/[id]/quiz/submit/route")); ({ sealLessonQuizSession: seal } = await import("@/lib/grading/lessonQuizSession"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: `Synthetic ${suffix}` } });
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${suffix}`, email: `student-${suffix}@example.invalid` } });
      await db.student.create({ data: { id: `profile-${suffix}`, userId: `student-${suffix}`, currentGrade: suffix === "A" ? 4 : 9 } });
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `student-${suffix}`, name: "Synthetic", subject: "MATH" } });
      await db.enrollment.create({ data: { studentId: `profile-${suffix}`, classId: `class-${suffix}` } });
      await db.curriculumContent.create({ data: { contentId: `content-${suffix}`, subject: "MATH", grade: suffix === "A" ? 4 : 9, contentType: "lesson", status: "published", version: "synthetic-only", payload: { title: "Synthetic", body: "Synthetic" } } });
    }
  });
  const setup = async (suffix = "A") => {
    h.actor = `student-${suffix}`;
    work = (await db.scheduledWork.create({ data: { contentId: `content-${suffix}`, classId: `class-${suffix}`, createdById: h.actor, scheduledDate: new Date() } })).id;
    quizId = `quiz-${work}`; token = seal({ userId: h.actor, lessonId: work, quizId, questions });
  };
  beforeEach(async () => { vi.clearAllMocks(); h.tasks = []; await db.adaptiveMasteryRecord.deleteMany(); await setup(); });
  afterEach(drain);
  afterAll(async () => { await drain(); await db?.$disconnect(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  const send = (options: { clientId?: string; token?: string; answers?: typeof answers } = {}) => submit(new NextRequest(`http://localhost/api/student/lessons/${work}/quiz/submit`, {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: `lesson_quiz_session=${options.token ?? token}` },
    body: JSON.stringify({ quizId, answers: options.answers ?? answers, ...(options.clientId ? { clientAttemptId: options.clientId } : {}) }),
  }), { params: { id: work } });
  const count = () => db.assessmentAttempt.count({ where: { metadata: { path: ["scheduledWorkId"], equals: work } } });
  const mastery = () => db.adaptiveMasteryRecord.findFirst({ where: { studentId: h.actor === "student-A" ? "profile-A" : "profile-B" } });
  it("masteryUpdated is true only after actual answer persistence commits", async () => {
    await db.$executeRawUnsafe('CREATE FUNCTION rec08_slow_mastery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.05); RETURN NEW; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec08_slow_mastery BEFORE INSERT OR UPDATE ON "AdaptiveMasteryRecord" FOR EACH ROW EXECUTE FUNCTION rec08_slow_mastery()');
    try { const response = await send(); expect(response.status).toBe(200); expect((await response.json()).adaptive.masteryUpdated).toBe(true); expect((await mastery())?.consecutiveCorrect).toBe(5); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec08_slow_mastery ON "AdaptiveMasteryRecord"'); await db.$executeRawUnsafe('DROP FUNCTION rec08_slow_mastery()'); }
  });
  it("replaying a cookie without any client ID records one attempt and one mastery update", async () => {
    const first = await (await send()).json(); await drain(); const before = await mastery(); const second = await (await send()).json(); await drain();
    expect(second).toMatchObject({ attemptId: first.attemptId, replayed: true }); expect(await count()).toBe(1); expect(await mastery()).toEqual(before);
  });
  it("changing the client UUID cannot consume the same sealed quiz again", async () => {
    const first = await (await send({ clientId: randomUUID() })).json(); await drain();
    const second = await (await send({ clientId: randomUUID() })).json(); await drain(); expect(second).toMatchObject({ attemptId: first.attemptId, replayed: true }); expect(await count()).toBe(1);
  });
  it("a consumed cookie cannot submit altered answers as a new attempt", async () => {
    await send(); await drain(); const before = await mastery(); const changed = answers.map((answer, index) => ({ ...answer, selectedIndex: index === 0 ? 1 : 0 }));
    expect((await send({ clientId: randomUUID(), answers: changed })).status).toBe(409); expect(await count()).toBe(1); expect(await mastery()).toEqual(before); expect(h.gap).not.toHaveBeenCalled();
  });
  it("the original client UUID replays after the response cleared its cookie", async () => {
    const id = randomUUID(); const first = await (await send({ clientId: id })).json(); await drain();
    const second = await (await send({ clientId: id, token: "" })).json(); expect(second).toMatchObject({ attemptId: first.attemptId, replayed: true, adaptive: { masteryUpdated: true } }); expect(await count()).toBe(1);
  });
  it.each(["foreign-user", "wrong-lesson"])("a %s client ID binding cannot replay into this lesson", async mismatch => {
    const id = randomUUID(); await db.assessmentAttempt.create({ data: { id, userId: mismatch === "foreign-user" ? "student-B" : "student-A", studentId: mismatch === "foreign-user" ? "profile-B" : "profile-A", schoolId: mismatch === "foreign-user" ? "school-B" : "school-A", assessmentId: quizId, status: "completed", score: 1, source: "student.lesson.quiz.submit", rawResponse: { answers }, metadata: { scheduledWorkId: "different-work" } } });
    expect((await send({ clientId: id, token: "" })).status).toBe(409); expect(await mastery()).toBeNull();
  });
  it("concurrent requests consume one cookie exactly once in native transactions", async () => {
    const responses = await Promise.all([send({ clientId: randomUUID() }), send({ clientId: randomUUID() })]); expect(responses.map(response => response.status)).toEqual([200, 200]); await drain();
    expect(await count()).toBe(1); expect((await mastery())?.consecutiveCorrect).toBe(5);
  });
  it("distinct legitimate sealed sessions retain all per-answer updates under concurrency", async () => {
    const otherToken = seal({ userId: h.actor, lessonId: work, quizId, questions });
    const responses = await Promise.all([send(), send({ token: otherToken })]); expect(responses.map(response => response.status)).toEqual([200, 200]); await drain();
    expect(await count()).toBe(2); expect((await mastery())?.consecutiveCorrect).toBe(10); expect((await mastery())?.score).toBeCloseTo(1 - 0.7 ** 10, 8);
  });
  it("equivalent base64 encodings do not create a second consumption identity", async () => {
    await send(); await drain(); expect((await send({ token: `${token}==`, clientId: randomUUID() })).status).toBe(200); await drain(); expect(await count()).toBe(1);
  });
  it("audit failure rolls back attempt, details and mastery and preserves the cookie for retry", async () => {
    await db.$executeRawUnsafe('CREATE FUNCTION rec08_refuse_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = \'student.lesson.quiz.submitted\' THEN RAISE EXCEPTION \'synthetic audit refusal\'; END IF; RETURN NEW; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec08_audit_failure BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION rec08_refuse_audit()');
    try { const response = await send(); expect(response.status).toBe(500); expect(response.headers.get("set-cookie")).toBeNull(); await drain(); expect(await count()).toBe(0); expect(await mastery()).toBeNull(); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec08_audit_failure ON "AuditLog"'); await db.$executeRawUnsafe('DROP FUNCTION rec08_refuse_audit()'); }
    expect((await send()).status).toBe(200);
  });
  it("mastery SQL failure never reports success or consumes the learner's attempt", async () => {
    await db.$executeRawUnsafe('CREATE FUNCTION rec08_refuse_mastery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'synthetic mastery refusal\'; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec08_mastery_failure BEFORE INSERT OR UPDATE ON "AdaptiveMasteryRecord" FOR EACH ROW EXECUTE FUNCTION rec08_refuse_mastery()');
    try { const response = await send(); expect(response.status).toBe(500); await drain(); expect(await count()).toBe(0); expect(await mastery()).toBeNull(); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec08_mastery_failure ON "AdaptiveMasteryRecord"'); await db.$executeRawUnsafe('DROP FUNCTION rec08_refuse_mastery()'); }
    expect((await send()).status).toBe(200);
  });
  it("gap review generation is not repeated by a consumed-cookie retry", async () => {
    const mixed = answers.map((answer, index) => ({ ...answer, selectedIndex: index === 0 ? 1 : 0 }));
    expect((await send({ answers: mixed })).status).toBe(200); await drain(); expect((await send({ clientId: randomUUID(), answers: mixed })).status).toBe(200); await drain(); expect(h.gap).toHaveBeenCalledTimes(1); expect(await count()).toBe(1);
  });
  it("invalid option indexes refuse without consumption or external review", async () => {
    const invalid = answers.map((answer, index) => ({ ...answer, selectedIndex: index === 0 ? 99 : 0 }));
    expect((await send({ answers: invalid })).status).toBe(400); expect(await count()).toBe(0); expect(h.gap).not.toHaveBeenCalled(); expect((await send()).status).toBe(200);
  });
  it("Grade9 own-school quiz persists only formative adaptive estimates, never official records", async () => {
    await setup("B"); expect((await send()).status).toBe(200); await drain(); expect((await mastery())?.consecutiveCorrect).toBe(5);
    expect(await db.grade.count()).toBe(0); expect(await db.studentMasteryProfile.count()).toBe(0); expect(await db.examCertification.count()).toBe(0);
  });
  it("an offline pending-review attempt stays unscored and cannot claim mastery persistence", async () => {
    const id = randomUUID(); await db.assessmentAttempt.create({ data: { id, userId: h.actor, studentId: "profile-A", schoolId: "school-A", assessmentId: quizId, status: "offline_pending_review", source: "offline.sync", score: null, rawResponse: { answers }, metadata: { contentId: "content-A" } } });
    const response = await send({ clientId: id, token: "" }); expect(response.status).toBe(200); expect(await response.json()).toMatchObject({ pendingReview: true, adaptive: { masteryUpdated: false } }); expect(await mastery()).toBeNull();
  });
});
