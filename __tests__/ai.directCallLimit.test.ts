/** Paid calls that do not go through routedCompletion: each has a limit check before it and one record after it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ check: vi.fn(), log: vi.fn(), canva: vi.fn(), options: vi.fn(), booking: vi.fn(async () => ({})), release: vi.fn(async () => ({})), embed: vi.fn(), film: vi.fn(), audio: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() } }));
vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: h.check }));
vi.mock("@/lib/ai/interactionLog", async (original) => ({ ...(await original<object>()), logAIInteraction: h.log }));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: async (work: (tx: unknown) => unknown) => work({ $executeRaw: vi.fn(), aiInteractionLog: { create: async () => ({ id: "booking" }) } }), aiInteractionLog: { update: h.booking, deleteMany: h.release }, lessonAudio: h.audio } }));
vi.mock("@/lib/ai/openaiClient", () => ({ getOpenAIClientOrThrow: () => ({ embeddings: { create: h.embed } }) }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { beta = { messages: { create: h.canva } }; constructor(options: unknown) { h.options(options); } } }));
vi.mock("@/lib/canva/config", () => ({ CANVA_MCP_URL: "https://canva.test", hasAnthropicApiKey: () => true }));
vi.mock("@/lib/canva/canvaOAuth", () => ({ resolveCanvaMcpAuthorizationToken: async () => null }));
vi.mock("@/lib/supabaseStorage", () => ({ uploadBinaryToSupabase: async () => "https://x/a.mp3" }));
vi.mock("@/lib/queue", () => ({ JobType: {}, enqueueJob: vi.fn(), isQueueConfigured: () => false }));
vi.mock("@higgsfield/client/v2", () => ({ higgsfield: { subscribe: h.film }, config: vi.fn() }));
vi.mock("@/lib/assets/generationTelemetry", () => ({ logAssetGenerationTelemetry: vi.fn() }));
import { NotEnoughCreditsError } from "@higgsfield/client";
import { generateHiggsfieldPromoVideo } from "@/lib/certifications/generateCertificationAssets";
import { generateElevenLabsLessonAudio } from "@/lib/lessons/elevenLabsLessonAudio";
import { generateCanvaAsset } from "@/lib/canva/canvaMcp";
import { embedTextForCacheScope } from "@/lib/ai/rag/embeddingService";
import { retrieveRelevantChunks } from "@/lib/ai/rag/retrievalService";
import { generateLessonIllustration } from "@/lib/media/generateIllustration";
import { visionQualityCheck } from "@/lib/media/imageQA";
import { processLessonMedia } from "@/lib/media/processLesson";
import { generateLessonAudioNow, processPendingLessonAudio } from "@/lib/lessons/audioGeneration";
import { processAudioJob } from "@/lib/audio/audioGenerationQueue";

const stopped = () => h.check.mockResolvedValue({ allowed: false, fallbackReason: "daily_cap_reached" });
const rows = () => h.log.mock.calls.map(([row]) => row), paid = () => rows().reduce((sum, row) => sum + row.estimatedCostUSD, 0);
const picture = { subjectFocus: "a leaf", subject: "SCIENCE", band: "4-8" as const };
beforeEach(() => {
  vi.resetAllMocks(); h.check.mockResolvedValue({ allowed: true, remaining: 100 }); h.booking.mockResolvedValue({}); h.release.mockResolvedValue({}); vi.stubEnv("FAL_KEY", "synthetic"); vi.stubEnv("OPENAI_API_KEY", "synthetic"); vi.stubEnv("ANTHROPIC_CANVA_MODEL", undefined as never); vi.stubEnv("MEDIA_VISION_QA", "0"); vi.stubEnv("NARRATION_VOICE_A_ENABLED", "false");
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-27T00:00:00Z"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("Canva", () => {
  const reply = (text: string) => ({ content: [{ type: "text", text }], usage: { input_tokens: 1000, output_tokens: 2000 } });
  it("asks nothing when the limit is reached", async () => {
    stopped(); await expect(generateCanvaAsset("Make a letter", { schoolId: "s-1" })).rejects.toMatchObject({ code: "ai_limit_reached" });
    expect(h.check).toHaveBeenCalledWith("curriculum", "s-1"); expect(h.canva).not.toHaveBeenCalled(); expect(h.log).not.toHaveBeenCalled();
  });
  it("records a reply that holds no design, because it was paid for too", async () => {
    h.canva.mockResolvedValue(reply("Sorry.")); await expect(generateCanvaAsset("Make a letter", { schoolId: "s-1" })).rejects.toThrow("Canva URL not returned");
    expect(rows()).toHaveLength(1); expect(rows()[0]).toMatchObject({ feature: "curriculum", schoolId: "s-1", model: "claude-sonnet-5-6", callKey: expect.any(String) }); expect(paid()).toBeCloseTo(0.022, 6);
  });
  it("keeps paid work when the record cannot be saved", async () => {
    h.canva.mockResolvedValue(reply("https://www.canva.com/design/abc/edit")); h.log.mockRejectedValue(new Error("database down"));
    expect(await generateCanvaAsset("Make a letter")).toMatchObject({ designId: "abc" });
  });
});

describe("the search index", () => {
  const vector = { data: [{ embedding: Array(1536).fill(0.1) }], usage: { total_tokens: 500 } };
  it("counts a pupil's question towards their school's tutor limit, and lesson indexing towards the curriculum limit", async () => {
    h.embed.mockResolvedValue(vector); await embedTextForCacheScope("What is a leaf?", { tenantId: "s-1", role: "student" }); await embedTextForCacheScope("A lesson", { tenantId: "global", role: "system" });
    expect(h.check.mock.calls).toEqual([["tutor", "s-1"], ["curriculum", undefined]]);
    expect(rows().map((row) => [row.feature, row.schoolId])).toEqual([["tutor", "s-1"], ["curriculum", undefined]]); expect(paid()).toBeCloseTo(1000 * 0.02 / 1e6, 9);
    expect(new Set(rows().map((row) => row.callKey)).size).toBe(2);
  });
  it("does not try again when the limit stopped it, and a question falls back to the free word search", async () => {
    stopped(); await expect(embedTextForCacheScope("Another lesson", { tenantId: "global", role: "system" })).rejects.toMatchObject({ code: "ai_limit_reached" }); expect(h.check).toHaveBeenCalledTimes(1);
    expect(await retrieveRelevantChunks({ question: "What is a root?", schoolId: "s-1", context: { role: "STUDENT" } } as never)).toEqual([]); expect(h.embed).not.toHaveBeenCalled();
  });
});

describe("pictures", () => {
  const web = (image: () => unknown) => vi.fn(async (url: string) => String(url).includes("fal.run") ? image() : { ok: true, arrayBuffer: async () => new Uint8Array(100).buffer });
  const made = { ok: true, json: async () => ({ images: [{ url: "https://fal/i.jpg" }] }) };
  it("records both paid tries when neither picture can be used", async () => {
    vi.stubGlobal("fetch", web(() => made)); expect(await generateLessonIllustration(picture)).toMatchObject({ ok: false, cost: 0.006 }); expect(rows()).toHaveLength(2); expect(paid()).toBeCloseTo(0.006, 6);
  });
  it.each([["the connection broke", () => { throw new Error("reset"); }, 2], ["no picture came back", () => ({ ok: true, json: async () => ({}) }), 2], ["the reply cannot be read", () => ({ ok: true, json: async () => { throw new Error("bad"); } }), 2], ["the request was refused", () => ({ ok: false, status: 422, text: async () => "" }), 0]])("counts the cost when %s only if it may have been charged", async (_why, image, count) => {
    vi.stubGlobal("fetch", web(image)); expect((await generateLessonIllustration(picture)).ok).toBe(false); expect(rows()).toHaveLength(count);
  });
  it("leaves the lesson as it was when the limit is reached", async () => {
    stopped(); const fetchMock = web(() => made); vi.stubGlobal("fetch", fetchMock);
    expect(await processLessonMedia({ contentId: "c", title: "The parts of a leaf", subject: "SCIENCE", grade: 5, body: "" } as never)).toMatchObject({ status: "PENDING", cost: 0, update: {} });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("fal.run"))).toEqual([]);
  });
  it("records the check of a picture even when its answer cannot be used", async () => {
    vi.stubEnv("MEDIA_VISION_QA", "1"); vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ model: "gpt-6-luna", choices: [{ finish_reason: "stop", message: { content: "fine" } }] }) })));
    expect(await visionQualityCheck({ imageUrl: "https://x/i.jpg", subjectFocus: "a leaf" })).toMatchObject({ ok: false, unchecked: true }); expect(rows()).toHaveLength(1); expect(paid()).toBeGreaterThan(0);
  });
});

describe("narration", () => {
  const text = Array.from({ length: 200 }, (_, i) => `The market in town number ${i} was busy that morning.`).join(" ");
  const request = { lessonId: "l-1", contentVersion: "v1", voice: "alloy", text, schoolId: "s-1" };
  const waiting = { id: "a-1", lessonId: "l-1", contentVersion: "v1", voice: "alloy", status: "PENDING", audioParts: null, lesson: { contentId: "l-1", version: "v1", grade: 5, subject: "ENGLISH", payload: { body: text } } };
  it("records each section once, so a lesson that stops part-way still counts what was paid", async () => {
    let made = 0; const provider = { readsExactly: true, generateMp3: async () => { if (++made === 3) throw new Error("provider down"); return Buffer.from("audio"); } };
    await expect(generateLessonAudioNow({ ...request, provider } as never)).rejects.toThrow("Audio part 3 failed"); expect(rows().filter((row) => row.requestType === "tts_section")).toHaveLength(2); expect(paid()).toBeGreaterThan(0);
    // Nobody knows whether the third part was charged, so its price stays booked.
    expect(h.release).not.toHaveBeenCalled(); expect(h.booking.mock.calls.at(-1)).toEqual([{ where: { id: "booking" }, data: { estimatedCostUSD: expect.closeTo(paid() / 2, 2) } }]);
  });
  it("gives the rest of the booking back when the vendor plainly refuses", async () => {
    const provider = { readsExactly: true, generateMp3: async () => { throw Object.assign(new Error("quota"), { status: 429 }); } }; await expect(generateLessonAudioNow({ ...request, provider } as never)).rejects.toThrow("quota"); expect(h.release).toHaveBeenCalledTimes(1); expect(paid()).toBe(0);
  });
  it("counts a finished lesson once", async () => {
    const provider = { readsExactly: true, generateMp3: async () => Buffer.from("audio") }; await generateLessonAudioNow({ ...request, provider } as never);
    expect(rows().at(-1)).toMatchObject({ requestType: "tts_generation_completed", estimatedCostUSD: 0 }); expect(paid()).toBeCloseTo(text.length * 15e-6, 3);
  });
  it("writes nothing and records nothing when the limit is reached", async () => {
    stopped(); const generateMp3 = vi.fn(); await expect(generateLessonAudioNow({ ...request, provider: { readsExactly: true, generateMp3 } } as never)).rejects.toMatchObject({ code: "ai_limit_reached" });
    expect(h.check).toHaveBeenCalledWith("curriculum", "s-1", expect.anything()); for (const mock of [generateMp3, h.audio.upsert, h.log]) expect(mock).not.toHaveBeenCalled();
  });
  it("puts a waiting lesson back in the queue when the limit is reached", async () => {
    stopped(); h.audio.findMany.mockResolvedValue([waiting, { ...waiting, id: "a-2" }]); h.audio.updateMany.mockResolvedValue({ count: 1 }); h.audio.update.mockResolvedValue({});
    expect(await processPendingLessonAudio(2)).toEqual([expect.objectContaining({ status: "PENDING" })]); expect(h.audio.update.mock.calls).toEqual([[{ where: { id: "a-1" }, data: { status: "PENDING" } }]]);
    h.audio.update.mockReset().mockResolvedValue({}); h.audio.findUnique.mockResolvedValueOnce(waiting); await processAudioJob("a-1"); expect(h.audio.update.mock.calls.at(-1)).toEqual([{ where: { id: "a-1" }, data: { status: "PENDING" } }]);
  });
});

describe("the teacher's narration button", () => {
  const text = Array.from({ length: 200 }, (_, i) => `The market in town number ${i} was busy that morning.`).join(" ");
  const make = () => generateElevenLabsLessonAudio({ lessonId: "l-1", contentVersion: "1", grade: 5, subject: "ENGLISH", text, schoolId: "s-1", userId: "t-1" });
  const web = (answer: () => unknown) => { const mock = vi.fn(async () => answer()); vi.stubGlobal("fetch", mock); return mock; };
  beforeEach(() => vi.stubEnv("ELEVENLABS_API_KEY", "synthetic"));
  it("asks nothing when the limit is reached", async () => {
    stopped(); const fetchMock = web(() => new Response("mp3")); await expect(make()).rejects.toMatchObject({ code: "ai_limit_reached", status: 429 });
    expect(h.check).toHaveBeenCalledWith("curriculum", "s-1", expect.anything()); expect(fetchMock).not.toHaveBeenCalled(); expect(h.log).not.toHaveBeenCalled();
  });
  it("records each part once, under the teacher's school", async () => {
    const fetchMock = web(() => new Response("mp3")); const { audioParts } = await make(); expect(audioParts.length).toBeGreaterThan(1); expect(fetchMock).toHaveBeenCalledTimes(audioParts.length);
    expect(rows()).toHaveLength(audioParts.length); expect(rows()[0]).toMatchObject({ schoolId: "s-1", userId: "t-1", provider: "elevenlabs", model: "eleven_turbo_v2", lessonId: "l-1" });
    expect(paid()).toBeCloseTo(audioParts.reduce((sum, part) => sum + part.charLength, 0) * 0.04 / 1000, 5);
  });
  it.each([
    ["the vendor refused", () => new Response("quota", { status: 429 }), 0], ["the vendor failed", () => new Response("oops", { status: 500 }), 1],
    ["the connection broke", () => { throw new Error("reset"); }, 1], ["the audio was cut off", () => ({ ok: true, arrayBuffer: async () => { throw new Error("reset"); } }), 1],
  ])("counts a failed part only when it may be charged: %s", async (_what, answer, count) => { web(answer); await expect(make()).rejects.toThrow(/ElevenLabs/); expect(rows()).toHaveLength(count); });
});

describe("the certification film", () => {
  const make = () => generateHiggsfieldPromoVideo({ title: "Exam", subject: "MATH", grade: 9, schoolId: "s-1", actorUserId: "a-1" });
  beforeEach(() => vi.stubEnv("HIGGSFIELD_CREDENTIALS", "id:secret"));
  it("asks nothing when the limit is reached", async () => {
    stopped(); await expect(make()).rejects.toMatchObject({ code: "ai_limit_reached" }); expect(h.check).toHaveBeenCalledWith("curriculum", "s-1"); expect(h.film).not.toHaveBeenCalled(); expect(h.log).not.toHaveBeenCalled();
  });
  it("records a film once, as a high estimate", async () => {
    h.film.mockResolvedValue({ video: { url: "https://x/v.mp4" } }); expect(await make()).toEqual({ videoUrl: "https://x/v.mp4" });
    expect(rows()).toHaveLength(1); expect(rows()[0]).toMatchObject({ provider: "higgsfield", schoolId: "s-1", userId: "a-1", estimatedCostUSD: 2, metadata: { priceBasis: "high_estimate" } });
  });
  it("records a reply without a film", async () => { h.film.mockResolvedValue({ status: "failed" }); await expect(make()).rejects.toThrow("Higgsfield URL not returned"); expect(rows()).toHaveLength(1); });
  it("records a broken connection, but not a refusal", async () => {
    h.film.mockRejectedValueOnce(new NotEnoughCreditsError()); await expect(make()).rejects.toThrow(); expect(rows()).toHaveLength(0);
    h.film.mockRejectedValueOnce(new Error("timeout")); await expect(make()).rejects.toThrow("timeout"); expect(rows()).toHaveLength(1);
  });
});
it("a design that failed is not asked again by the library: it may have been made and charged", async () => {
  h.check.mockResolvedValue({ allowed: true }); h.canva.mockRejectedValueOnce(new Error("timeout")); await expect(generateCanvaAsset("A cover")).rejects.toThrow("timeout");
  expect(h.canva).toHaveBeenCalledTimes(1); expect(h.options).toHaveBeenLastCalledWith(expect.objectContaining({ maxRetries: 0 }));
});
