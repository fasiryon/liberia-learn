/** Lesson audio: versioned files, whole text, real prices. Fake network only. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lessonAudioObjectPath } from "@/lib/audio/lessonAudioPath";
import { estimateElevenLabsCostUsd } from "@/lib/elevenlabs";
import { generateElevenLabsLessonAudio } from "@/lib/lessons/elevenLabsLessonAudio";
import { uploadBinaryToSupabase } from "@/lib/supabaseStorage";

// The spending limit has its own tests in ai.directCallLimit.test.ts. Here it always allows the call.
vi.mock("@/lib/ai/directSpend", () => ({ reserveAiLimit: vi.fn(async () => ({ record: async () => {}, keep: () => {}, release: async () => {} })) }));

const base = { lessonId: "g4-math-1", contentVersion: "v1", voice: "alloy", sourceText: "One half.", audio: Buffer.from("a"), grade: 4, subject: "MATH", partNumber: 1 };
beforeEach(() => { vi.stubEnv("SUPABASE_URL", "https://storage.example.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic"); vi.stubEnv("ELEVENLABS_API_KEY", "synthetic"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("lessonAudioObjectPath", () => {
  it("changes with the version, voice, text, audio, part and lesson", () => {
    const paths = [base, { ...base, contentVersion: "v2" }, { ...base, voice: "nova" }, { ...base, sourceText: "One third." }, { ...base, audio: Buffer.from("b") }, { ...base, partNumber: 2 }, { ...base, lessonId: "g4-math-2" }].map(lessonAudioObjectPath);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths[0]).toMatch(/^grade-4\/math\/g4-math-1\/v1\/alloy\/[0-9a-f]{12}\/part-1-[0-9a-f]{16}\.mp3$/);
    expect(lessonAudioObjectPath(base)).toBe(paths[0]);
  });
  it("cannot leave its folder", () => {
    expect(lessonAudioObjectPath({ ...base, lessonId: "../../x", contentVersion: "..", voice: "a/b" }).split("/")).not.toContain("..");
  });
});

describe("immutable uploads", () => {
  const upload = (immutable?: boolean) => uploadBinaryToSupabase({ bucket: "lesson-audio", path: "p.mp3", contentType: "audio/mpeg", body: Buffer.from("a"), immutable });
  it("never replaces an existing file, and accepts the same file again", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: { headers: Record<string, string> }) => new Response('{"statusCode":"409","error":"Duplicate"}', { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await upload(true)).toContain("/lesson-audio/p.mp3");
    expect(fetchMock.mock.calls[0][1].headers["x-upsert"]).toBe("false");
    await expect(upload()).rejects.toThrow("Supabase upload failed (400)");
    expect(fetchMock.mock.calls[1][1].headers["x-upsert"]).toBe("true");
  });
  it("still fails on a real error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"error":"Bucket not found"}', { status: 400 })));
    await expect(upload(true)).rejects.toThrow("Supabase upload failed (400)");
  });
});

describe("ElevenLabs narration", () => {
  const text = Array.from({ length: 400 }, (_, i) => `Sentence ${i} explains fractions.`).join(" ");
  it("sends the whole of a long lesson, in order", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
      if (url.includes("api.elevenlabs.io")) { sent.push(JSON.parse(init.body).text); return new Response(`mp3-${sent.length}`); }
      return new Response("{}");
    }));
    const { storageUrl, audioParts } = await generateElevenLabsLessonAudio({ lessonId: "l", contentVersion: "1", grade: 4, subject: "MATH", text });
    expect(text.length).toBeGreaterThan(12_000);
    expect(sent.join(" ")).toBe(text);
    expect(sent.every(part => part.length <= 3500)).toBe(true);
    expect(audioParts.map(p => p.partNumber)).toEqual(sent.map((_, i) => i + 1));
    expect(new Set(audioParts.map(p => p.storageUrl)).size).toBe(sent.length);
    expect(storageUrl).toBe(audioParts[0].storageUrl);
  });
  it("records nothing when one part fails", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.includes("api.elevenlabs.io") && ++calls === 2 ? new Response("quota", { status: 429 }) : new Response("ok")));
    await expect(generateElevenLabsLessonAudio({ lessonId: "l", contentVersion: "1", grade: 4, subject: "MATH", text })).rejects.toThrow("ElevenLabs error 429");
  });
  it("estimates cost at the listed price", () => {
    expect(estimateElevenLabsCostUsd("a".repeat(10_000), "eleven_flash_v2_5")).toBe(0.4);
    expect(estimateElevenLabsCostUsd("a".repeat(10_000), "eleven_multilingual_v2")).toBe(0.8);
  });
});
