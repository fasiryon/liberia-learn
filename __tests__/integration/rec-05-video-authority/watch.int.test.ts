import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A" }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_05_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec05_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Native loopback only. */ }
if (process.env.LL_REC_05_DB_TEST === "1" && !admitted) throw Error("REC-05 requires its own loopback database/pool2");
describe.skipIf(!admitted)("REC-05 canonical video telemetry authority", () => {
  let db: PrismaClient;
  let watch: typeof import("@/app/api/student/video/[videoId]/watch/route").POST;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ POST: watch } = await import("@/app/api/student/video/[videoId]/watch/route"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: `Synthetic ${suffix}` } });
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${suffix}`, email: `student-${suffix}@example.invalid` } });
      await db.student.create({ data: { userId: `student-${suffix}`, currentGrade: suffix === "A" ? 4 : 9 } });
    }
    await db.user.create({ data: { id: "no-school", role: "STUDENT", email: "no-school@example.invalid" } });
    await db.curriculumContent.create({ data: { contentId: "rec05-content", grade: 4, subject: "MATH", contentType: "lesson", status: "draft", version: "test-only", payload: {} } });
    for (const id of ["own", "foreign", "unscoped", "inactive", "pending", "zero-duration"]) await db.lessonVideo.create({ data: {
      id, lessonId: "rec05-content", uploadedBy: "student-A", title: "Synthetic", storageUrl: "https://example.invalid/synthetic", durationSeconds: id === "zero-duration" ? 0 : 100, fileSize: 1,
      schoolId: id === "foreign" ? "school-B" : id === "unscoped" ? null : "school-A", isActive: id !== "inactive", status: id === "pending" ? "PENDING" : "APPROVED",
    } });
  });
  beforeEach(async () => { h.actor = "student-A"; await db.videoWatchEvent.deleteMany(); await db.lessonVideo.updateMany({ data: { viewCount: 0 } }); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const send = (watchedSecs: unknown = 1, totalSecs: unknown = 100, id = "own") => watch(new Request(`http://localhost/api/student/video/${id}/watch`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ watchedSecs, totalSecs }) }), { params: { videoId: id } });
  const row = () => db.videoWatchEvent.findFirstOrThrow({ where: { videoId: "own", studentId: "student-A" } });
  const views = async () => (await db.lessonVideo.findUniqueOrThrow({ where: { id: "own" } })).viewCount;
  it("forging a one-second total cannot mark a hundred-second video completed", async () => {
    expect((await send(1, 1)).status).toBe(200); expect(await row()).toMatchObject({ totalSecs: 100, watchedSecs: 1, completedAt: null }); expect(await views()).toBe(0);
  });
  it("legitimate 90 percent telemetry uses stored duration and increments once", async () => {
    expect((await send(90, 10000)).status).toBe(200); expect(await row()).toMatchObject({ watchedSecs: 90, totalSecs: 100 }); expect((await row()).completedAt).not.toBeNull(); expect(await views()).toBe(1);
  });
  it("replayed lower telemetry preserves the first completion and maximum position", async () => {
    await send(95); const first = await row(); await send(1, 1); expect(await row()).toMatchObject({ watchedSecs: 95, completedAt: first.completedAt, totalSecs: 100 }); expect(await views()).toBe(1);
  });
  it("concurrent first completions increment the counter exactly once", async () => {
    const results = await Promise.all([send(90), send(100)]); expect(results.map(result => result.status)).toEqual([200, 200]); expect(await views()).toBe(1); expect(await db.videoWatchEvent.count()).toBe(1); expect((await row()).watchedSecs).toBe(100);
  });
  it("invalid canonical duration refuses without inventing completion", async () => { expect((await send(1, 1, "zero-duration")).status).toBe(400); expect(await db.videoWatchEvent.count()).toBe(0); });
  it.each([[null], ["10"], [-1], [1.5], [100000], [{}]])("invalid or out-of-range position %j refuses before writes", async watchedSecs => {
    expect((await send(watchedSecs)).status).toBe(400); expect(await db.videoWatchEvent.count()).toBe(0); expect(await views()).toBe(0);
  });
  it.each(["foreign", "unscoped", "inactive", "pending"])("%s video is unavailable to this learner", async id => {
    expect((await send(100, 100, id)).status).toBe(404); expect(await db.videoWatchEvent.count()).toBe(0); expect((await db.lessonVideo.findUniqueOrThrow({ where: { id } })).viewCount).toBe(0);
  });
  it("a learner without canonical school context cannot mutate telemetry", async () => { h.actor = "no-school"; expect((await send()).status).toBe(403); expect(await db.videoWatchEvent.count()).toBe(0); });
  it("a real counter write failure rolls back the watch event and completion claim", async () => {
    await db.$executeRawUnsafe('CREATE FUNCTION rec05_refuse_counter() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION \'synthetic counter refusal\'; END $$');
    await db.$executeRawUnsafe('CREATE TRIGGER rec05_counter_failure BEFORE UPDATE OF "viewCount" ON "LessonVideo" FOR EACH ROW EXECUTE FUNCTION rec05_refuse_counter()');
    try { expect((await send(100)).status).toBe(500); expect(await db.videoWatchEvent.count()).toBe(0); expect(await views()).toBe(0); }
    finally { await db.$executeRawUnsafe('DROP TRIGGER rec05_counter_failure ON "LessonVideo"'); await db.$executeRawUnsafe('DROP FUNCTION rec05_refuse_counter()'); }
  });
  it("watch telemetry does not create mastery, lesson completion, grades or exam records", async () => {
    expect((await send(100)).status).toBe(200);
    expect(await db.studentProgress.count()).toBe(0); expect(await db.grade.count()).toBe(0); expect(await db.examAttempt.count()).toBe(0); expect(await db.masteryRecord.count()).toBe(0);
  });
});
