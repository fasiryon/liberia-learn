/** The previous voice: a section is asked again only after a plain "too many requests", which is not charged. */
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ options: [] as Record<string, unknown>[], create: vi.fn() }));
vi.mock("openai", () => ({ default: class { audio = { speech: { create: h.create } }; constructor(options: Record<string, unknown>) { h.options.push(options); } } }));
vi.mock("@/lib/audio/narrationVoice", async (original) => ({ ...(await original<object>()), isNarrationOpen: () => true }));
import { createOpenAiLessonAudioProvider } from "@/lib/audio/lessonAudioProvider";

const section = { text: "A short section.", voice: "alloy" }, sound = { arrayBuffer: async () => new Uint8Array([1, 2]).buffer };
const failed = (status?: number) => Object.assign(new Error("failed"), { status });
const run = async () => { const asked = createOpenAiLessonAudioProvider("synthetic").generateMp3(section); asked.catch(() => {}); await vi.runAllTimersAsync(); return asked; };
beforeEach(() => { vi.useFakeTimers(); h.create.mockReset(); h.options.length = 0; });

it("the vendor's own library never repeats a paid request, and a request ends", async () => {
  h.create.mockResolvedValue(sound); await run(); expect(h.options).toEqual([expect.objectContaining({ maxRetries: 0, timeout: expect.any(Number) })]);
});
it.each([["a server error", 500], ["a broken connection", undefined], ["a refusal", 400]])("%s is not asked again", async (_name, status) => {
  h.create.mockRejectedValue(failed(status)); await expect(run()).rejects.toThrow("failed"); expect(h.create).toHaveBeenCalledTimes(1);
});
it("too many requests is asked again, at most twice", async () => {
  h.create.mockRejectedValueOnce(failed(429)).mockResolvedValue(sound); expect(await run()).toHaveLength(2); expect(h.create).toHaveBeenCalledTimes(2);
  h.create.mockReset().mockRejectedValue(failed(429)); await expect(run()).rejects.toThrow("failed"); expect(h.create).toHaveBeenCalledTimes(3);
});
