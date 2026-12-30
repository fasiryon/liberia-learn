import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildLessonAudioIntegrity } from "@/lib/audio/lessonAudioIntegrity";
const db = vi.hoisted(() => ({ findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), upsert: vi.fn(async (a: any) => ({ id: "a", ...a.create, ...a.update })) }));
const lessons = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { $transaction: async (work: (tx: unknown) => unknown) => work({ $executeRaw: vi.fn(), aiInteractionLog: { create: async () => ({ id: "booking" }) } }), aiInteractionLog: { update: async () => ({}), deleteMany: async () => ({}) }, lessonAudio: db, curriculumContent: { findMany: lessons } } }));
vi.mock("@/lib/queue", () => ({ JobType: {}, enqueueJob: vi.fn(), isQueueConfigured: () => false }));
vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: async () => ({ allowed: true, remaining: 100 }) }));
vi.mock("@/lib/ai/interactionLog", () => ({ logAIInteraction: vi.fn() }));
vi.mock("@/lib/supabaseStorage", () => ({ uploadBinaryToSupabase: vi.fn(async (i: any) => `https://x/${i.path}`) }));
const text = "The market was busy that morning.";
beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("NARRATION_VOICE_A_ENABLED", "true"); vi.stubEnv("TTS_STOP_GENERATION", "false"); db.findFirst.mockResolvedValue(null); });
describe("Voice A while a lesson is being recorded or was stopped", () => {
  it("1 a learner's request while the FIRST section is recording does not queue it again", async () => {
    db.findUnique.mockResolvedValue({ id: "a", voice: "marin", status: "PROCESSING", contentVersion: "v1", generatedAt: new Date(), audioParts: null, storageUrl: "" });
    const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
    await queueLessonAudioGeneration({ lessonId: "l", contentVersion: "v1", text });
    expect(db.upsert).not.toHaveBeenCalled();
  });
  it("2 a bulk request while a lesson is recording does not queue it again", async () => {
    lessons.mockResolvedValue([{ contentId: "l", version: "v1", payload: { body_standard: text }, audioAssets: [{ voice: "marin", status: "PROCESSING", contentVersion: "v1", generatedAt: new Date(), audioParts: null }] }]);
    const { enqueueLessonAudio } = await import("@/lib/audio/audioGenerationQueue");
    const r = await enqueueLessonAudio({ grade: 4, subject: "MATH" } as never);
    expect(r.total).toBe(1); expect(db.upsert).not.toHaveBeenCalled();
  });
  it("3 the admin process button does not start a lesson that is being recorded", async () => {
    db.findMany.mockResolvedValue([]);
    const { processPendingLessonAudio } = await import("@/lib/lessons/audioGeneration");
    await processPendingLessonAudio(1);
    const where = JSON.stringify(db.findMany.mock.calls[0][0].where);
    expect(where.includes("PROCESSING") && !where.includes("generatedAt")).toBe(false);
  });
  it("4 a stopped lesson whose words changed gives a learner no unheard clip", async () => {
    const { learnerAudio } = await import("@/lib/audio/narrationCheck"); const { processAudioJob } = await import("@/lib/audio/audioGenerationQueue");
    const audioParts = [{ partNumber: 1, status: "HELD", charLength: 5, storageUrl: "https://x/unheard.mp3", ...buildLessonAudioIntegrity({ sourceText: "older words", audio: Buffer.from("a") }) }];
    db.findUnique.mockResolvedValue({ id: "a", lessonId: "l", voice: "marin", status: "PROCESSING", contentVersion: "v1", audioParts, lesson: { contentId: "l", version: "v2", grade: 4, subject: "MATH", payload: { body_standard: text } } });
    await processAudioJob("a"); const data = db.update.mock.calls[0][0].data; expect(data.status).toBe("STALE");
    expect(JSON.stringify(learnerAudio({ storageUrl: "", audioParts, ...data }))).not.toContain("unheard.mp3");
  });
});
