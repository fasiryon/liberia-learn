import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
const h = vi.hoisted(() => ({ actor: "admin", cached: null as unknown, get: vi.fn(), set: vi.fn() }));
vi.mock("@upstash/redis", () => ({ Redis: { fromEnv: () => ({ get: h.get, set: h.set }) } }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => {
  const { prisma } = await import("@/lib/db"); return prisma.user.findUniqueOrThrow({ where: { id: h.actor } });
} }));
let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_REC_14_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/rec14_t2_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "2"; } catch {}
if ((process.env.LL_REC_14_DB_TEST === "1" || process.env.LL_REC_NATIVE_EXPECTED === "14") && !admitted) throw Error("REC-14 requires own loopback PostgreSQL database/pool2");
describe.skipIf(!admitted)("REC-14 persisted curriculum coverage contracts", () => {
  let db: PrismaClient; let build: typeof import("@/app/api/admin/curriculum/coverage/route").buildCoverageMatrix;
  let get: typeof import("@/app/api/admin/curriculum/coverage/route").GET;
  let subjects: string[]; let serial = 0;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db")); ({ buildCoverageMatrix: build, GET: get } = await import("@/app/api/admin/curriculum/coverage/route"));
    ({ SUBJECTS: subjects } = await import("@/lib/curriculum/coverageShared"));
    for (const suffix of ["A", "B"]) {
      await db.school.create({ data: { id: `school-${suffix}`, name: "Synthetic only" } });
      await db.user.create({ data: { id: `student-${suffix}`, role: "STUDENT", schoolId: `school-${suffix}`, email: `student-${suffix}@example.invalid` } });
    }
    await db.user.create({ data: { id: "admin", role: "ADMIN", isPlatformAdmin: true, schoolId: "school-A", email: "admin@example.invalid" } });
  });
  beforeEach(async () => { await db.curriculumContent.deleteMany(); h.actor = "admin"; h.cached = null; h.get.mockReset().mockImplementation(async () => h.cached); h.set.mockReset().mockResolvedValue("OK"); });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });
  const content = (grade: number, subject: string, status = "published", contentType = "lesson") => db.curriculumContent.create({ data: { id: `row-${++serial}`, contentId: `content-${serial}`, grade, subject, status, contentType, version: "synthetic-only", payload: {} } });
  it("uses current taxonomy codes for computer science and engineering with the existing eight-column contract", () => {
    expect(subjects).toEqual(["MATH", "SCIENCE", "LITERACY", "ENGLISH", "SOCIAL_STUDIES", "CIVICS", "COMPUTER_SCIENCE", "ENGINEERING_FOUNDATIONS"]);
  });
  it("Grade4 canonical computer-science rows reach the unchanged national gate", async () => {
    for (let index = 0; index < 15; index++) await content(4, "COMPUTER_SCIENCE");
    expect((await build()).matrix.G4.COMPUTER_SCIENCE).toMatchObject({ approved: 15, meetsGate: true });
  });
  it("Grade9 canonical engineering rows are counted with approved status", async () => {
    for (let index = 0; index < 15; index++) await content(9, "ENGINEERING_FOUNDATIONS", "APPROVED");
    expect((await build()).matrix.G9.ENGINEERING_FOUNDATIONS).toMatchObject({ approved: 15, meetsGate: true });
  });
  it("pending and review states remain distinct in canonical columns", async () => {
    await content(9, "COMPUTER_SCIENCE", "PENDING_APPROVAL"); await content(9, "COMPUTER_SCIENCE", "NEEDS_REVIEW");
    expect((await build()).matrix.G9.COMPUTER_SCIENCE).toMatchObject({ approved: 0, pending: 1, needsReview: 1, meetsGate: false });
  });
  it("generated audio joins by the actual contentId foreign key", async () => {
    const row = await content(4, "MATH"); expect(row.id).not.toBe(row.contentId);
    await db.lessonAudio.create({ data: { lessonId: row.contentId, contentVersion: row.version, status: "GENERATED" } });
    expect((await build()).matrix.G4.MATH).toMatchObject({ approved: 1, withAudio: 1 });
  });
  it("legacy English and literacy columns retain their existing separate behavior", async () => {
    await content(4, "ENGLISH"); await content(4, "LITERACY"); const matrix = (await build()).matrix;
    expect(matrix.G4.ENGLISH.approved).toBe(1); expect(matrix.G4.LITERACY.approved).toBe(1);
  });
  it("non-lesson content is excluded and reading does not alter stored curriculum", async () => {
    await content(9, "MATH", "published", "exam"); const before = await db.curriculumContent.findMany();
    expect((await build()).matrix.G9.MATH.approved).toBe(0); expect(await db.curriculumContent.findMany()).toEqual(before);
  });
  it("stale cached retired-code matrices are rebuilt under the existing cache key", async () => {
    await content(9, "ENGINEERING_FOUNDATIONS"); const empty = { approved: 0, pending: 0, needsReview: 0, withAudio: 0, meetsGate: false };
    h.cached = { matrix: Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`G${index + 1}`, Object.fromEntries(["MATH", "SCIENCE", "LITERACY", "ENGLISH", "SOCIAL_STUDIES", "CIVICS", "CS", "ENGINEERING"].map(subject => [subject, empty]))])), summary: { totalCells: 96 }, deserts: [] };
    const response = await get(); expect(response.status).toBe(200); expect((await response.json()).matrix.G9.ENGINEERING_FOUNDATIONS.approved).toBe(1);
    expect(h.set).toHaveBeenCalledWith("cache:curriculum:coverage", expect.any(Object), { ex: 1800 });
  });
  it("a valid current cached result remains usable without a database scan", async () => {
    h.cached = await build(); await db.$executeRawUnsafe('ALTER TABLE "CurriculumContent" RENAME TO "rec14_unavailable_content"');
    try { expect((await get()).status).toBe(200); expect(h.set).not.toHaveBeenCalled(); }
    finally { await db.$executeRawUnsafe('ALTER TABLE "rec14_unavailable_content" RENAME TO "CurriculumContent"'); }
  });
  for (const suffix of ["A", "B"]) it(`a learner in school ${suffix} cannot access the national coverage administration route`, async () => {
    h.actor = `student-${suffix}`; expect((await get()).status).toBe(403); expect(h.get).not.toHaveBeenCalled(); expect(h.set).not.toHaveBeenCalled();
  });
  it("a failed curriculum scan never caches fabricated zero coverage", async () => {
    await db.$executeRawUnsafe('ALTER TABLE "CurriculumContent" RENAME TO "rec14_unavailable_content"');
    try { expect((await get()).status).toBe(500); expect(h.set).not.toHaveBeenCalled(); }
    finally { await db.$executeRawUnsafe('ALTER TABLE "rec14_unavailable_content" RENAME TO "CurriculumContent"'); }
  });
});
