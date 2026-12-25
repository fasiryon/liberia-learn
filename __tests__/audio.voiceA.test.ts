import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mockTranscribe = vi.hoisted(() => vi.fn());
const mockClient = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({ default: class { audio = { transcriptions: { create: mockTranscribe } }; constructor(options: unknown) { mockClient(options); } }, toFile: async (data: Buffer, name: string) => ({ data, name }) }));
import { createVoiceAProvider, pcmToMp3 } from "@/lib/audio/voiceAProvider";
import { VOICE_A, estimateNarrationCostUsd, isNarrationOpen, narrationSections, newRecordingVoice, openNarrationVoices, playableVoices } from "@/lib/audio/narrationVoice";

const MODEL = "gpt-realtime-2.1-mini", TEXT = "Three quarters is greater than two thirds.";
const second = () => { const pcm = Buffer.alloc(48_000); for (let i = 0; i < 24_000; i++) pcm.writeInt16LE(Math.round(8000 * Math.sin(i / 10)), i * 2); return pcm; };
/** Plays the vendor's side of one conversation and records what was sent to it. */
function vendor(over: { model?: string; status?: string; sound?: boolean; drop?: boolean; error?: boolean; junk?: boolean } = {}) {
  const sent: any[] = [], calls: { url: string; headers: Record<string, string> }[] = [], close = vi.fn();
  const open = (url: string, headers: Record<string, string>) => {
    calls.push({ url, headers });
    const say = (event: unknown) => queueMicrotask(() => socket.onmessage?.({ data: typeof event === "string" ? event : JSON.stringify(event) }));
    const socket: any = { close, send: (raw: string) => {
      const event = JSON.parse(raw); sent.push(event);
      if (event.type === "session.update") say(over.junk ? "{" : over.error ? { type: "error", error: { code: "insufficient_quota", message: "private detail" } } : { type: "session.updated", session: { model: over.model ?? MODEL } });
      if (event.type === "response.create") {
        if (over.drop) return queueMicrotask(() => socket.onclose?.({}));
        if (over.sound !== false) say({ type: "response.output_audio.delta", delta: second().toString("base64") });
        say({ type: "response.done", response: { status: over.status ?? "completed" } });
      }
    } };
    queueMicrotask(() => socket.onopen?.()); return socket;
  };
  return { open, sent, calls, close };
}
const read = (v = vendor(), voice = VOICE_A) => createVoiceAProvider("test-key", v.open).generateMp3({ text: TEXT, voice });

beforeEach(() => { vi.stubEnv("NARRATION_VOICE_A_ENABLED", "true"); vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("Voice A", () => {
  it("sends the lesson text once and returns a small MP3", async () => {
    const v = vendor(), mp3 = await read(v);
    expect(v.calls).toEqual([{ url: `wss://api.openai.com/v1/realtime?model=${MODEL}`, headers: { Authorization: "Bearer test-key" } }]);
    expect(v.sent.map(e => e.type)).toEqual(["session.update", "conversation.item.create", "response.create"]);
    expect(v.sent[0].session.audio.output.voice).toBe("marin");
    expect(v.sent[1].item.content[0].text).toBe(TEXT);
    // An MP3 frame starts with eleven set bits. One second at 48 kbit/s is about 6,000 bytes, and the sound was 48,000.
    expect(mp3[0]).toBe(0xff); expect(mp3[1] & 0xe0).toBe(0xe0); expect(mp3.length).toBeGreaterThan(5_000); expect(mp3.length).toBeLessThan(8_000);
    expect(v.close).toHaveBeenCalled();
  });
  it("sends no lesson text to a model it did not ask for", async () => {
    const v = vendor({ model: "gpt-realtime-3" }); await expect(read(v)).rejects.toThrow("narration_wrong_model");
    expect(v.sent.map(e => e.type)).toEqual(["session.update"]);
  });
  it.each([["an answer that was cut short", { status: "incomplete" }, "narration_voice_incomplete"], ["silence", { sound: false }, "narration_voice_silent"], ["a dropped line", { drop: true }, "narration_voice_disconnected"],
    ["a refused request", { error: true }, "narration_voice_error:insufficient_quota"], ["an unreadable reply", { junk: true }, "narration_voice_bad_reply"]])("never keeps %s, and does not ask twice", async (_n, over, message) => {
    const v = vendor(over); await expect(read(v)).rejects.toThrow(message); expect(v.calls).toHaveLength(1);
  });
  it("gives up after 150 seconds", async () => {
    vi.useFakeTimers(); const open = () => ({ send: vi.fn(), close: vi.fn() }) as any;
    const waiting = expect(createVoiceAProvider("k", open).generateMp3({ text: TEXT, voice: VOICE_A })).rejects.toThrow("narration_voice_timeout");
    await vi.advanceTimersByTimeAsync(150_000); await waiting;
  });
  it("sends nothing while switched off, or for another voice", async () => {
    const v = vendor(); await expect(read(v, "alloy")).rejects.toThrow("narration_wrong_voice");
    vi.stubEnv("NARRATION_VOICE_A_ENABLED", ""); await expect(read(v)).rejects.toThrow("narration_not_available_yet"); expect(v.calls).toHaveLength(0);
  });
  it("must be checked by transcript, with one paid request", async () => {
    const p = createVoiceAProvider("k", vendor().open); expect(p.readsExactly).toBeUndefined();
    mockTranscribe.mockResolvedValueOnce({ text: "Three quarters." }); expect(await p.transcribe!(Buffer.from("x"))).toBe("Three quarters.");
    expect(mockTranscribe.mock.calls[0][0]).toMatchObject({ model: "gpt-transcribe", file: { name: "clip.mp3" } }); expect(mockClient).toHaveBeenCalledWith(expect.objectContaining({ maxRetries: 0 }));
  });
  it("converts an empty or odd-sized sound without failing", async () => { expect((await pcmToMp3(Buffer.alloc(0))).length).toBeGreaterThanOrEqual(0); expect((await pcmToMp3(Buffer.alloc(2001))).length).toBeGreaterThan(0); });
});

describe("choosing the voice", () => {
  it("keeps today's voice until Voice A is switched on", () => { vi.stubEnv("NARRATION_VOICE_A_ENABLED", ""); expect([newRecordingVoice(), playableVoices(), openNarrationVoices()]).toEqual(["alloy", ["alloy"], isNarrationOpen("alloy") ? ["alloy"] : []]); });
  it("still records after today's voice closes on 6 January", () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-06T00:00:00Z"));
    expect([newRecordingVoice(), isNarrationOpen(), openNarrationVoices(), playableVoices()]).toEqual(["marin", true, ["marin"], ["marin", "alloy"]]);
    vi.stubEnv("NARRATION_VOICE_A_ENABLED", ""); expect([isNarrationOpen(), openNarrationVoices()]).toEqual([false, []]);
  });
  it("budgets Voice A above the dearest clip that was measured", () => { expect(estimateNarrationCostUsd("x".repeat(1000), "marin")).toBeGreaterThan(0.0575 + 0.0024); expect(estimateNarrationCostUsd("x".repeat(1000), "alloy")).toBe(0.015); });

  it("never asks for a longer answer than the vendor allows, even for a 3,500-character paragraph", async () => {
    const paragraph = "word ".repeat(700).trim(), sections = narrationSections(paragraph, VOICE_A); expect(paragraph.length).toBeGreaterThan(3_490); expect(sections.join(" ")).toBe(paragraph); expect(narrationSections(paragraph, "alloy")).toHaveLength(1);
    for (const section of sections) { const v = vendor(); await createVoiceAProvider("k", v.open).generateMp3({ text: section, voice: VOICE_A }); const asked = v.sent[0].session.max_output_tokens; expect(asked).toBeLessThanOrEqual(4096); expect(asked).toBeGreaterThan(section.length * 2.7); }
    const v = vendor(); await createVoiceAProvider("k", v.open).generateMp3({ text: paragraph, voice: VOICE_A }); expect(v.sent[0].session.max_output_tokens).toBe(4096);
  });
});
