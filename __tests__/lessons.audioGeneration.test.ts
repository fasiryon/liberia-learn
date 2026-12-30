import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildLessonAudioIntegrity } from "@/lib/audio/lessonAudioIntegrity";

const mockFindUnique = vi.hoisted(() => vi.fn());
const mockFindFirst = vi.hoisted(() => vi.fn());
const mockFindMany = vi.hoisted(() => vi.fn());
const mockUpdate = vi.hoisted(() => vi.fn());
const mockUpdateMany = vi.hoisted(() => vi.fn(async () => ({ count: 1 })));
const mockUpsert = vi.hoisted(() => vi.fn());
const mockCreate = vi.hoisted(() => vi.fn());
const mockEnqueueJob = vi.hoisted(() => vi.fn());
const mockIsQueueConfigured = vi.hoisted(() => vi.fn());
const mockLogAIInteraction = vi.hoisted(() => vi.fn());
const mockUploadBinaryToSupabase = vi.hoisted(() => vi.fn());
const mockSpeechCreate = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: async (work: (tx: unknown) => unknown) => work({ $executeRaw: vi.fn(), aiInteractionLog: { create: async () => ({ id: "booking" }) } }), aiInteractionLog: { update: async () => ({}), deleteMany: async () => ({}) },
    lessonAudio: {
      findUnique: mockFindUnique,
      findFirst: mockFindFirst,
      findMany: mockFindMany,
      update: mockUpdate,
      updateMany: mockUpdateMany,
      upsert: mockUpsert,
      create: mockCreate,
    },
  },
}));

vi.mock("@/lib/queue", () => ({
  JobType: { GENERATE_LESSON_AUDIO: "GENERATE_LESSON_AUDIO" },
  enqueueJob: mockEnqueueJob,
  isQueueConfigured: mockIsQueueConfigured,
}));

vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: async () => ({ allowed: true, remaining: 100 }) }));
vi.mock("@/lib/ai/interactionLog", () => ({
  logAIInteraction: mockLogAIInteraction,
}));

vi.mock("@/lib/supabaseStorage", () => ({
  uploadBinaryToSupabase: mockUploadBinaryToSupabase,
}));

vi.mock("openai", () => ({
  default: vi.fn().mockImplementation(function () {
    return { audio: { speech: { create: mockSpeechCreate } } };
  }),
}));

describe("lesson audio generation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsQueueConfigured.mockReturnValue(true);
    mockCreate.mockImplementation(async (args) => ({ id: "audio-1", ...args.data }));
    mockUpsert.mockImplementation(async (args) => ({ id: "audio-1", ...args.create, ...args.update }));
    mockUploadBinaryToSupabase.mockImplementation(async (input) => `https://supabase.example/storage/v1/object/public/${input.bucket}/${input.path}`);
    mockSpeechCreate.mockResolvedValue({
      arrayBuffer: async () => Buffer.from("mp3").buffer,
    });
    vi.stubEnv("OPENAI_API_KEY", "test-key");
  });

  it("reuses generated audio for the current version", async () => {
    const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
    mockFindUnique.mockResolvedValueOnce({
      id: "audio-1",
      status: "GENERATED",
      audioParts: [{
        partNumber: 1,
        status: "GENERATED",
        charLength: "Full lesson text".length,
        ...buildLessonAudioIntegrity({ sourceText: "Full lesson text", audio: Buffer.from("mp3") }),
      }],
    });
    const result = await queueLessonAudioGeneration({
      lessonId: "lesson-1",
      contentVersion: "v1",
      text: "Full lesson text",
    });
    expect(result.id).toBe("audio-1");
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockEnqueueJob).not.toHaveBeenCalled();
  });

  it("uses async queue path instead of blocking inline generation", async () => {
    const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
    mockFindUnique.mockResolvedValueOnce(null);
    await queueLessonAudioGeneration({
      lessonId: "lesson-1",
      contentVersion: "v1",
      text: "Full lesson text",
    });
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "PENDING" }),
    }));
    expect(mockEnqueueJob).toHaveBeenCalledWith("GENERATE_LESSON_AUDIO", expect.objectContaining({
      lessonId: "lesson-1",
      contentVersion: "v1",
    }));
  });

  it("logs estimated cost", async () => {
    const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
    mockFindUnique.mockResolvedValueOnce(null);
    await queueLessonAudioGeneration({
      lessonId: "lesson-1",
      contentVersion: "v1",
      text: "a".repeat(1000),
    });
    expect(mockLogAIInteraction).toHaveBeenCalledWith(expect.objectContaining({
      requestType: "tts_generation_queued",
      estimatedCostUSD: 0, // Paid later, section by section.
      metadata: expect.objectContaining({ expectedCostUSD: 0.015 }),
    }));
  });

  it("reports stale generated audio when content version changes", async () => {
    const { getCurrentLessonAudio } = await import("@/lib/lessons/audioGeneration");
    mockFindFirst.mockResolvedValueOnce({ id: "audio-1", contentVersion: "old", status: "GENERATED" });
    const result = await getCurrentLessonAudio("lesson-1", "new");
    expect(result.status).toBe("STALE");
  });

  it("processes pending audio from learner-safe projected text", async () => {
    mockFindMany.mockResolvedValueOnce([{
      id: "audio-1",
      lessonId: "lesson-1",
      contentVersion: "v1",
      voice: "alloy",
      lesson: {
        contentId: "lesson-1",
        version: "v1",
        grade: 5,
        subject: "ENGLISH",
        payload: {
          body_standard: "## Teacher Guidance\nSECRET ANSWER",
          studentMaterials: {
            learnerMaterial: "Read the learner passage aloud.",
            guidedItems: ["Underline the key sentence."],
            independentItems: ["Write one response."],
            masteryTask: "Explain your evidence.",
          },
        },
      },
    }]);
    mockUpdate.mockResolvedValue({});
    mockFindUnique.mockResolvedValueOnce(null);
    const { processPendingLessonAudio } = await import("@/lib/lessons/audioGeneration");
    const result = await processPendingLessonAudio(1);

    expect(result[0]).toMatchObject({ lessonId: "lesson-1", status: "GENERATED" });
    expect(mockSpeechCreate).toHaveBeenCalled();
    const narration = mockSpeechCreate.mock.calls[0][0].input as string;
    expect(narration).toContain("Read the learner passage aloud.");
    expect(narration).not.toContain("SECRET ANSWER");
  });

  it("generates long lesson audio as multiple parts under 3500 characters", async () => {
    const { generateLessonAudioNow } = await import("@/lib/lessons/audioGeneration");
    mockFindUnique.mockResolvedValueOnce({ audioParts: [] });
    const text = `${"Sentence one has clear narration. ".repeat(120)}\n\n${"Sentence two continues the lesson. ".repeat(120)}`;

    const result = await generateLessonAudioNow({
      lessonId: "long-literacy-lesson",
      contentVersion: "v1",
      text,
      grade: 5,
      subject: "LITERACY",
    });

    const inputs = mockSpeechCreate.mock.calls.map((call) => call[0].input);
    expect(inputs.length).toBeGreaterThan(1);
    expect(inputs.every((input: string) => input.length <= 3500)).toBe(true);
    expect(mockUploadBinaryToSupabase).toHaveBeenCalledWith(expect.objectContaining({
      bucket: "lesson-audio",
      path: expect.stringMatching(/^grade-5\/literacy\/long-literacy-lesson\/v1\/alloy\/[0-9a-f]{12}\/part-1-[0-9a-f]{16}\.mp3$/),
      immutable: true,
    }));
    expect(mockUpsert).toHaveBeenLastCalledWith(expect.objectContaining({
      update: expect.objectContaining({
        status: "GENERATED",
        audioParts: expect.arrayContaining([
          expect.objectContaining({ partNumber: 1, status: "GENERATED" }),
        ]),
      }),
    }));
    expect(result.status).toBe("GENERATED");
  });

  describe("from the voice's closing date", () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-06T00:00:00Z")); });
    afterEach(() => { vi.useRealTimers(); });
    const request = { lessonId: "lesson-1", contentVersion: "v2", text: "Full lesson text" };
    const nothingHappened = () => { for (const mock of [mockUpsert, mockCreate, mockUpdate, mockUpdateMany, mockEnqueueJob, mockLogAIInteraction, mockSpeechCreate, mockUploadBinaryToSupabase]) expect(mock).not.toHaveBeenCalled(); };
    it("new narration is not available, and nothing is written, queued or sent", async () => {
      const { generateLessonAudioNow, processPendingLessonAudio, queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
      const { createOpenAiLessonAudioProvider } = await import("@/lib/audio/lessonAudioProvider");
      mockFindUnique.mockResolvedValue({ id: "old", status: "GENERATED", storageUrl: "https://a/old.mp3", audioParts: [] });
      expect(await queueLessonAudioGeneration(request)).toMatchObject({ status: "NOT_AVAILABLE" });
      await expect(generateLessonAudioNow(request)).rejects.toThrow("narration_not_available_yet");
      await expect(createOpenAiLessonAudioProvider().generateMp3({ text: "x", voice: "alloy" })).rejects.toThrow("narration_not_available_yet");
      expect(await processPendingLessonAudio(5)).toEqual([]); nothingHappened(); mockFindUnique.mockReset();
    });
    it("existing audio still plays, and work that was waiting says so", async () => {
      const { getCurrentLessonAudio, queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
      const audioParts = [{ partNumber: 1, status: "GENERATED", charLength: 16, storageUrl: "https://a/1.mp3", ...buildLessonAudioIntegrity({ sourceText: request.text, audio: Buffer.from("mp3") }) }];
      const row = { id: "a", status: "GENERATED", contentVersion: "v2", storageUrl: "https://a/1.mp3", audioParts };
      mockFindUnique.mockResolvedValueOnce(row); expect(await queueLessonAudioGeneration(request)).toBe(row);
      mockFindFirst.mockResolvedValueOnce(row); expect((await getCurrentLessonAudio("lesson-1", "v2", "alloy", request.text)).status).toBe("GENERATED");
      mockFindFirst.mockResolvedValueOnce({ ...row, status: "PENDING" }); expect((await getCurrentLessonAudio("lesson-1", "v2")).status).toBe("NOT_AVAILABLE"); nothingHappened();
    });
    it("the day before, narration still works", async () => {
      vi.setSystemTime(new Date("2027-01-05T23:59:59Z")); mockFindUnique.mockResolvedValueOnce(null);
      const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
      expect(await queueLessonAudioGeneration(request)).toMatchObject({ status: "PENDING" });
    });
  });

  describe("a clip with an approved respelling (CoS N-1)", () => {
    const input = { lessonId: "lesson-1", contentVersion: "v1", text: "Musu went to Gbarnga." };
    const now = async (over: object = {}) => (await import("@/lib/lessons/audioGeneration")).generateLessonAudioNow({ ...input, ...over });
    it("is held for a listener even with today's voice, which has no transcript check", async () => {
      mockFindUnique.mockResolvedValueOnce(null);
      const record = await now();
      expect(mockSpeechCreate.mock.calls[0][0]).toMatchObject({ input: "Musu went to Barn Ga." });
      expect(record).toMatchObject({ status: "HELD", storageUrl: "", audioParts: [{ status: "HELD" }] });
    });
    it("is held even when the transcript matches, because a transcript cannot judge a name", async () => {
      mockFindUnique.mockResolvedValueOnce(null);
      expect(await now({ provider: { generateMp3: async () => Buffer.from("mp3"), transcribe: async () => "Musu went to Gbarnga." } })).toMatchObject({ status: "HELD" });
    });
    it("leaves a lesson without those words, or with a word that is only proposed, as it was", async () => {
      for (const text of ["Musu went to Buchanan.", "Musu went to Voinjama."]) { mockFindUnique.mockResolvedValueOnce(null); expect(await now({ text })).toMatchObject({ status: "GENERATED" }); }
    });
    it("makes only the rejected part again, and keeps the other parts even if that fails", async () => {
      const text = `${"Musu went to Gbarnga. ".repeat(160)}\n\n${"They went to Kakata. ".repeat(160)}`;
      mockFindUnique.mockResolvedValueOnce(null);
      const first = await now({ text }), parts = first.audioParts as any[]; expect(parts.length).toBeGreaterThan(1);
      const rejected = [{ ...parts[0], review: { decision: "REJECTED" } }, ...parts.slice(1)];
      mockSpeechCreate.mockClear().mockRejectedValueOnce(new Error("down")); mockFindUnique.mockResolvedValueOnce({ ...first, status: "PROCESSING", audioParts: rejected });
      await expect(now({ text })).rejects.toThrow("down");
      const failed = mockUpsert.mock.calls.at(-1)![0].update; expect(failed.audioParts).toHaveLength(parts.length); expect(failed.audioParts[1]).toMatchObject({ status: "HELD", storageUrl: parts[1].storageUrl });
      mockSpeechCreate.mockClear(); mockFindUnique.mockResolvedValueOnce({ ...first, ...failed });
      const again = await now({ text }); expect(mockSpeechCreate).toHaveBeenCalledTimes(1);
      expect(again).toMatchObject({ status: "HELD" }); expect((again.audioParts as any[])[0].review).toBeUndefined();
    });
    it("a retry after a failure does not buy the held part again", async () => {
      const text = `${"Musu went to Gbarnga. ".repeat(160)}\n\n${"The market was busy. ".repeat(160)}`;
      mockFindUnique.mockResolvedValueOnce(null); mockSpeechCreate.mockResolvedValueOnce({ arrayBuffer: async () => Buffer.from("one").buffer }).mockRejectedValueOnce(new Error("down"));
      await expect(now({ text })).rejects.toThrow("down");
      const failed = mockUpsert.mock.calls.at(-1)![0].update; expect(failed.audioParts[0]).toMatchObject({ status: "HELD" });
      mockSpeechCreate.mockClear(); mockFindUnique.mockResolvedValueOnce({ id: "audio-1", ...failed });
      const record = await now({ text });
      expect(record).toMatchObject({ status: "HELD" }); expect(mockSpeechCreate).toHaveBeenCalledTimes((record.audioParts as unknown[]).length - 1);
    });
  });

  describe("a voice that may not read word for word", () => {
    const input = { lessonId: "lesson-1", contentVersion: "v1", text: "Musu has 12 plantains." };
    const voice = (heard: string | null | Error) => ({ generateMp3: vi.fn(async () => Buffer.from("mp3")), transcribe: vi.fn(async () => { if (heard instanceof Error) throw heard; return heard; }) });
    const generate = async (provider: object) => { mockFindUnique.mockResolvedValueOnce(null); const { generateLessonAudioNow } = await import("@/lib/lessons/audioGeneration"); return generateLessonAudioNow({ ...input, provider: provider as never }); };
    it("is refused without a transcript check, before anything is bought or written", async () => {
      const provider = { generateMp3: vi.fn() };
      await expect(generate(provider)).rejects.toThrow("narration_check_required"); expect(provider.generateMp3).not.toHaveBeenCalled(); expect(mockUpsert).not.toHaveBeenCalled();
    });
    it("a failed or held replacement leaves finished audio as it was; a good one replaces it", async () => {
      const { generateLessonAudioNow } = await import("@/lib/lessons/audioGeneration"), { buildLessonAudioIntegrity } = await import("@/lib/audio/lessonAudioIntegrity");
      const text = "Musu has 12 plantains.", prior = { id: "old", status: "GENERATED", storageUrl: "https://a/old.mp3", audioParts: [{ partNumber: 1, status: "GENERATED", charLength: 22, ...buildLessonAudioIntegrity({ sourceText: text, audio: Buffer.from("old") }), generatorVersion: "older" }] };
      const replace = (provider: object) => { mockUpsert.mockClear(); mockFindUnique.mockResolvedValueOnce(prior); return generateLessonAudioNow({ lessonId: "lesson-1", contentVersion: "v1", text, provider: provider as never }); };
      await expect(replace({ ...voice("x"), generateMp3: vi.fn().mockRejectedValue(new Error("down")) })).rejects.toThrow("down"); expect(mockUpsert).not.toHaveBeenCalled();
      await expect(replace(voice("Musu has twenty plantains."))).rejects.toThrow("narration_replacement_held"); expect(mockUpsert).not.toHaveBeenCalled();
      expect(await replace(voice("Musu has twelve plantains."))).toMatchObject({ status: "GENERATED" }); expect(mockUpsert).toHaveBeenCalledTimes(1);
    });
    it("a matching clip is ready, with its check stored", async () => expect(await generate(voice("Musu has twelve plantains."))).toMatchObject({ status: "GENERATED", audioParts: [{ status: "GENERATED", check: { verdict: "PASS" } }] }));
    it.each([["different words", "Hello! Musu has 12 plantains."], ["no transcript", null], ["a failed transcription", new Error("down")]])("a clip with %s is stored for a listener but not served", async (_name, heard) => {
      const record = await generate(voice(heard));
      expect(record).toMatchObject({ status: "HELD", storageUrl: "", audioParts: [{ status: "HELD", check: { verdict: "HOLD" } }] });
      const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration"); mockUpsert.mockClear(); mockCreate.mockClear(); mockUpdateMany.mockClear(); mockFindUnique.mockResolvedValueOnce(record);
      expect(await queueLessonAudioGeneration(input)).toMatchObject({ status: "HELD", audioParts: null }); for (const mock of [mockUpsert, mockCreate, mockUpdateMany]) expect(mock).not.toHaveBeenCalled();
    });
  });

  describe("with Voice A switched on", () => {
    beforeEach(() => { vi.stubEnv("NARRATION_VOICE_A_ENABLED", "true"); mockFindFirst.mockReset(); mockFindUnique.mockReset(); });
    afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
    const text = "Full lesson text", request = { lessonId: "lesson-1", contentVersion: "v1", text };
    const finished = (over: object = {}) => ({ id: "old", voice: "alloy", status: "GENERATED", contentVersion: "v1", storageUrl: "https://a/1.mp3", audioParts: [{ partNumber: 1, status: "GENERATED", charLength: 16, storageUrl: "https://a/1.mp3", ...buildLessonAudioIntegrity({ sourceText: text, audio: Buffer.from("mp3") }) }], ...over });
    it("keeps playing a finished recording in the older voice, and does not buy it again", async () => {
      const { getCurrentLessonAudio, queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
      mockFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(finished()); expect(await getCurrentLessonAudio("lesson-1", "v1", undefined, text)).toMatchObject({ status: "GENERATED", audio: { id: "old" } });
      mockFindUnique.mockResolvedValueOnce(null); mockFindFirst.mockResolvedValueOnce(finished()); expect(await queueLessonAudioGeneration(request)).toMatchObject({ id: "old" });
      for (const mock of [mockUpsert, mockCreate, mockUpdateMany, mockEnqueueJob, mockSpeechCreate]) expect(mock).not.toHaveBeenCalled();
    });
    it("plays the older recording while the new one waits for a listener", async () => {
      const { getCurrentLessonAudio } = await import("@/lib/lessons/audioGeneration");
      mockFindFirst.mockResolvedValueOnce(finished({ id: "new", voice: "marin", status: "HELD" })).mockResolvedValueOnce(finished()); expect(await getCurrentLessonAudio("lesson-1", "v1", undefined, text)).toMatchObject({ status: "GENERATED", audio: { id: "old" } });
    });
    it("does not play an older recording of other words", async () => {
      const { getCurrentLessonAudio } = await import("@/lib/lessons/audioGeneration");
      mockFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(finished()); expect(await getCurrentLessonAudio("lesson-1", "v1", undefined, "New words")).toEqual({ status: "NOT_GENERATED", audio: null });
    });
    it("asks for Voice A on and after 6 January, with its own model and price", async () => {
      vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-06T00:00:00Z")); mockFindUnique.mockResolvedValueOnce(null); mockFindFirst.mockResolvedValueOnce(null);
      const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration");
      expect(await queueLessonAudioGeneration(request)).toMatchObject({ status: "PENDING", voice: "marin" });
      expect(mockCreate.mock.calls[0][0].data.estimatedCostUsd).toBeCloseTo(text.length * 70e-6, 6); expect(mockLogAIInteraction).toHaveBeenCalledWith(expect.objectContaining({ model: "gpt-realtime-2.1-mini" }));
    });
    it("continues a stopped lesson after the sections it already paid for", async () => {
      const long = Array.from({ length: 60 }, (_, i) => `The market in town number ${i} was busy that morning.`).join(" "), { narrationSections } = await import("@/lib/audio/narrationVoice"), sections = narrationSections(long, "marin"); expect(sections.length).toBeGreaterThan(2);
      const { generateLessonAudioNow, queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration"), asked: string[] = []; let stopAt = 2;
      const provider = { generateMp3: async ({ text: words }: { text: string }) => { if (asked.length === stopAt) return new Promise<Buffer>(() => {}); asked.push(words); return Buffer.from(words); }, transcribe: async (audio: Buffer) => audio.toString() };
      mockUpdate.mockReset().mockResolvedValue({}); mockFindUnique.mockResolvedValueOnce(null); void generateLessonAudioNow({ ...request, text: long, voice: "marin", provider }); await vi.waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
      const saved = { id: "a", voice: "marin", status: "PROCESSING", contentVersion: "v1", storageUrl: "", ...mockUpdate.mock.calls[1][0].data }; expect(saved.audioParts).toHaveLength(2);
      mockUpsert.mockClear(); mockFindUnique.mockResolvedValueOnce(saved); mockFindFirst.mockResolvedValueOnce(null); expect(await queueLessonAudioGeneration({ ...request, text: long })).toMatchObject({ status: "PENDING" }); for (const mock of [mockCreate, mockUpdateMany]) expect(mock).not.toHaveBeenCalled();
      const old = { ...saved, generatedAt: new Date(Date.now() - 11 * 60_000) }; mockFindUnique.mockResolvedValueOnce(old); mockFindFirst.mockResolvedValueOnce(null); await queueLessonAudioGeneration({ ...request, text: long }); expect(mockUpdateMany.mock.calls[0]).toMatchObject([{ where: { status: "PROCESSING", generatedAt: old.generatedAt }, data: { audioParts: saved.audioParts } }]);
      stopAt = -1; mockFindUnique.mockResolvedValueOnce(old); expect(await generateLessonAudioNow({ ...request, text: long, voice: "marin", provider })).toMatchObject({ status: "GENERATED" }); expect(asked).toEqual(sections);
    });
    it("a request for a waiting lesson, or a run that lost the claim, buys nothing", async () => {
      const { processPendingLessonAudio, queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration"), waiting = { ...finished({ id: "w", voice: "marin", status: "PENDING", generatedAt: new Date() }), lessonId: "lesson-1", lesson: { contentId: "lesson-1", version: "v1", grade: 4, subject: "MATH", payload: { body_standard: text } } };
      mockFindUnique.mockResolvedValueOnce(waiting); mockFindFirst.mockResolvedValueOnce(null); expect(await queueLessonAudioGeneration(request)).toMatchObject({ status: "PENDING", audioParts: null });
      mockFindMany.mockResolvedValueOnce([waiting]); mockUpdateMany.mockResolvedValueOnce({ count: 0 }); expect(await processPendingLessonAudio(1)).toEqual([]);
      for (const mock of [mockUpsert, mockCreate, mockEnqueueJob, mockUploadBinaryToSupabase]) expect(mock).not.toHaveBeenCalled();
    });
    it.each([["a run took the stopped lesson", true], ["another request added it", false]])("queues nothing when %s after it was read", async (_name, existed) => {
      const stopped = finished({ id: "s", voice: "marin", status: "FAILED", generatedAt: null }); mockFindUnique.mockResolvedValueOnce(existed ? stopped : null); mockFindFirst.mockResolvedValueOnce(null);
      if (existed) mockUpdateMany.mockResolvedValueOnce({ count: 0 }); else mockCreate.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }));
      const { queueLessonAudioGeneration } = await import("@/lib/lessons/audioGeneration"); expect(await queueLessonAudioGeneration(request)).toMatchObject({ status: "PENDING", audioParts: null });
      for (const mock of [mockEnqueueJob, mockLogAIInteraction]) expect(mock).not.toHaveBeenCalled();
    });
    it.each([["the same words", text, "GENERATED"], ["one changed word", "Full lesson test", "HELD"], ["no transcript", null, "HELD"]])("a clip with %s is stored as expected", async (_n, heard, status) => {
      mockFindUnique.mockResolvedValueOnce(null); const { generateLessonAudioNow } = await import("@/lib/lessons/audioGeneration");
      expect(await generateLessonAudioNow({ ...request, voice: "marin", provider: { generateMp3: async () => Buffer.from("mp3"), transcribe: async () => heard } })).toMatchObject({ status, voice: "marin" });
    });
  });
});
