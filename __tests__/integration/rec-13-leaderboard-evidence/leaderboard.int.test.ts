import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_13_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec13_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch {}
if ((process.env.LL_REC_13_DB_TEST === "1" || process.env.LL_REC_NATIVE_EXPECTED === "13") && !admitted) throw Error("REC-13 requires own loopback PostgreSQL database/pool2");
describe.skipIf(!admitted)("REC-13 truthful tenant-scoped leaderboard evidence", () => {
  let db: PrismaClient; let build: typeof import("@/lib/gamification/leaderboardService").buildWeeklyLeaderboard;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ buildWeeklyLeaderboard: build } = await import("@/lib/gamification/leaderboardService"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: "Synthetic only" } });
      await db.user.create({ data: { id: `teacher-${suffix}`, role: "TEACHER", schoolId: `school-${suffix}`, email: `teacher-${suffix}@example.invalid` } });
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${suffix}`, email: `student-${suffix}@example.invalid`, name: "Synthetic Learner" } });
      await db.student.create({ data: { id: `profile-${suffix}`, userId: `student-${suffix}`, currentGrade: suffix === "A" ? 4 : 9 } });
      await db.class.create({ data: { id: `class-${suffix}`, schoolId: `school-${suffix}`, teacherId: `teacher-${suffix}`, name: "Synthetic", subject: "MATH", gradeLevel: suffix === "A" ? 4 : 9 } });
      await db.enrollment.create({ data: { studentId: `profile-${suffix}`, classId: `class-${suffix}` } });
    }
  });
  beforeEach(async () => { await db.assessmentAttempt.deleteMany(); await db.learningEvent.deleteMany(); await db.weeklyLeaderboard.deleteMany(); await db.studentStreak.deleteMany(); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const run = (suffix = "A") => build(`class-${suffix}`, `school-${suffix}`);
  const attempt = (score: number | null, maxScore: number | null, suffix = "A", scope: { schoolId?: string; classId?: string } = {}) => db.assessmentAttempt.create({ data: { userId: `student-${suffix}`, studentId: `profile-${suffix}`, schoolId: `school-${suffix}`, classId: `class-${suffix}`, score, maxScore, ...scope } });
  const event = (suffix = "A", scope: { schoolId?: string; classId?: string } = {}) => db.learningEvent.create({ data: { eventType: "lesson.completed", userId: `student-${suffix}`, studentId: `profile-${suffix}`, schoolId: `school-${suffix}`, classId: `class-${suffix}`, ...scope } });
  for (const suffix of ["A", "B"]) it(`legitimate Grade ${suffix === "A" ? 4 : 9} calculations remain finite and persist`, async () => {
    await attempt(3, 4, suffix); await event(suffix); const result = await run(suffix);
    expect(result.entries).toMatchObject([{ studentId: `student-${suffix}`, firstName: "Synthetic", quizAvg: 75, lessonsCompleted: 1, score: 48, rank: 1 }]);
    expect((await db.weeklyLeaderboard.findFirstOrThrow({ where: { classId: `class-${suffix}` } })).entries).toEqual(result.entries);
  });
  it("zero denominators are excluded instead of producing NaN", async () => { await attempt(0, 0); expect((await run()).entries[0]).toMatchObject({ quizAvg: 0, score: 0 }); });
  it("negative denominators are excluded", async () => { await attempt(1, -1); expect((await run()).entries[0]).toMatchObject({ quizAvg: 0, score: 0 }); });
  it("ungraded attempts never fabricate zero scores", async () => { await attempt(null, 1); await attempt(1, 1); expect((await run()).entries[0].quizAvg).toBe(100); });
  it("a nonfinite value rejected by Prisma preserves the prior ranking", async () => {
    await run(); const original = await db.weeklyLeaderboard.findFirstOrThrow();
    const row = await attempt(1, 1); await db.$executeRaw`UPDATE "AssessmentAttempt" SET "score" = 'NaN'::double precision WHERE "id" = ${row.id}`;
    await expect(run()).rejects.toThrow(); expect(await db.weeklyLeaderboard.findFirstOrThrow()).toEqual(original);
  });
  it("out-of-range points are excluded rather than inflating or reversing scores", async () => {
    await attempt(1, 2); await attempt(2, 1); expect((await run()).entries[0].quizAvg).toBe(50);
    await attempt(-1, 1); expect((await run()).entries[0].quizAvg).toBe(50);
  });
  it("a mismatched class and school refuses before persisting", async () => { await expect(build("class-A", "school-B")).rejects.toMatchObject({ status: 403 }); expect(await db.weeklyLeaderboard.count()).toBe(0); });
  it("another school or class cannot contribute evidence for the same account", async () => {
    await attempt(1, 2); await event(); await attempt(1, 1, "A", { schoolId: "school-B", classId: "class-B" }); await event("A", { schoolId: "school-B", classId: "class-B" });
    await attempt(1, 1, "A", { classId: "other-class" }); await event("A", { classId: "other-class" });
    expect((await run()).entries[0]).toMatchObject({ quizAvg: 50, lessonsCompleted: 1, score: 35 });
  });
  it("a corrupt cross-school enrollment cannot expose a foreign learner", async () => {
    const enrollment = await db.enrollment.create({ data: { studentId: "profile-B", classId: "class-A" } });
    try { expect((await run()).entries.map(row => row.studentId)).toEqual(["student-A"]); }
    finally { await db.enrollment.delete({ where: { id: enrollment.id } }); }
  });
  it("opt-out still excludes legitimate learners", async () => {
    await db.studentStreak.create({ data: { studentId: "student-A", optOut: true } }); expect((await run()).entries).toEqual([]);
  });
  it("an unavailable event query refuses and preserves the prior ranking", async () => {
    await event(); await run(); const original = await db.weeklyLeaderboard.findFirstOrThrow();
    await db.$executeRawUnsafe('ALTER TABLE "LearningEvent" RENAME TO "rec13_unavailable_events"');
    try { await expect(run()).rejects.toThrow(); expect(await db.weeklyLeaderboard.findFirstOrThrow()).toEqual(original); }
    finally { await db.$executeRawUnsafe('ALTER TABLE "rec13_unavailable_events" RENAME TO "LearningEvent"'); }
  });
  it("a failed ranking write leaves the previous snapshot intact", async () => {
    await run(); const original = await db.weeklyLeaderboard.findFirstOrThrow(); await event();
    await db.$executeRawUnsafe('CREATE FUNCTION rec13_refuse_ranking() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'synthetic ranking refusal\'; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec13_ranking_failure BEFORE UPDATE ON "WeeklyLeaderboard" FOR EACH ROW EXECUTE FUNCTION rec13_refuse_ranking()');
    try { await expect(run()).rejects.toThrow(); expect(await db.weeklyLeaderboard.findFirstOrThrow()).toEqual(original); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec13_ranking_failure ON "WeeklyLeaderboard"'); await db.$executeRawUnsafe('DROP FUNCTION rec13_refuse_ranking()'); }
  });
  it("legacy null maximum retains the existing unit-scale interpretation", async () => { await attempt(0.5, null); expect((await run()).entries[0].quizAvg).toBe(50); });
});
