import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "student-A" }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => {
  const { prisma } = await import("@/lib/db"); const user = await prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
  if (!roles.includes(user.role)) throw Object.assign(Error("Forbidden"), { status: 403 }); return user;
} }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_04_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec04_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch { /* Local only. */ }
if (process.env.LL_REC_04_DB_TEST === "1" && !admitted) throw Error("REC-04 requires its own loopback database/pool2");
describe.skipIf(!admitted)("REC-04 native monotonic video progress", () => {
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
    await db.curriculumContent.create({ data: { contentId: "rec04-content", subject: "MATH", grade: 4, contentType: "lesson", status: "draft", version: "test-only", payload: {} } });
    await db.lessonVideo.create({ data: { id: "video", lessonId: "rec04-content", uploadedBy: "student-A", title: "Synthetic", storageUrl: "https://example.invalid/synthetic", durationSeconds: 100, fileSize: 1, status: "APPROVED", schoolId: "school-A", isActive: true } });
  });
  beforeEach(async () => {
    h.actor = "student-A"; await db.videoWatchEvent.deleteMany(); await db.lessonVideo.update({ where: { id: "video" }, data: { viewCount: 0 } });
    await db.videoWatchEvent.create({ data: { videoId: "video", studentId: "student-A", watchedSecs: 80, totalSecs: 100 } });
  });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const send = (watchedSecs: number, extra = {}) => watch(new Request("http://localhost/api/student/video/video/watch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ watchedSecs, totalSecs: 100, ...extra }) }), { params: { videoId: "video" } });
  const row = () => db.videoWatchEvent.findUniqueOrThrow({ where: { videoId_studentId: { videoId: "video", studentId: "student-A" } } });
  it("a lower subsequent watch position cannot erase recorded progress", async () => { expect((await send(20)).status).toBe(200); expect((await row()).watchedSecs).toBe(80); });
  it("completed progress cannot move backwards or change its original completion time", async () => {
    const completedAt = new Date(2026, 0, 1);
    await db.videoWatchEvent.update({ where: { id: (await row()).id }, data: { watchedSecs: 100, completedAt } });
    expect((await send(10)).status).toBe(200); expect(await row()).toMatchObject({ watchedSecs: 100, completedAt });
    expect((await db.lessonVideo.findUniqueOrThrow({ where: { id: "video" } })).viewCount).toBe(0);
  });
  it("a new higher position advances progress", async () => { expect((await send(85)).status).toBe(200); expect((await row()).watchedSecs).toBe(85); });
  it("a new watch row starts at its reported position", async () => {
    await db.videoWatchEvent.deleteMany(); expect((await send(40)).status).toBe(200); expect((await row()).watchedSecs).toBe(40);
  });
  it("concurrent high and low positions preserve the maximum in PostgreSQL", async () => {
    const results = await Promise.all([send(85), send(20)]); expect(results.map(result => result.status)).toEqual([200, 200]);
    expect((await row()).watchedSecs).toBe(85);
  });
  it("body identifiers cannot overwrite another school's learner progress", async () => {
    await db.videoWatchEvent.create({ data: { videoId: "video", studentId: "student-B", watchedSecs: 65, totalSecs: 100 } });
    const other = await db.videoWatchEvent.findFirstOrThrow({ where: { studentId: "student-B" } });
    expect((await send(85, { studentId: "student-B", schoolId: "school-B" })).status).toBe(200);
    expect(await db.videoWatchEvent.findUniqueOrThrow({ where: { id: other.id } })).toEqual(other);
  });
  it("negative progress is refused without writes", async () => {
    const before = await row(); expect((await send(-1)).status).toBe(400); expect(await row()).toEqual(before);
  });
});
