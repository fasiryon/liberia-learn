/** The image check must never accept an image it did not check. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { visionQualityCheck } from "@/lib/media/imageQA";
import { generateLessonIllustration } from "@/lib/media/generateIllustration";

vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: async () => ({ allowed: true }) }));
vi.mock("@/lib/ai/interactionLog", () => ({ logAIInteraction: vi.fn() }));

const input = { imageUrl: "https://example.test/i.jpg", subjectFocus: "a leaf" };
const usage = { prompt_tokens: 10, completion_tokens: 5 };
const says = (content: string, finish_reason: string | undefined = "stop", rest: object = {}) => ({ ok: true, json: async () => ({ model: "gpt-6-luna", usage, choices: [{ finish_reason, message: { content } }], ...rest }) });
const good = '{"text":false,"anatomy":false,"subject":true}';
beforeEach(() => { vi.stubEnv("MEDIA_VISION_QA", "1"); vi.stubEnv("OPENAI_API_KEY", "synthetic"); vi.stubEnv("MEDIA_VISION_MODEL", ""); vi.stubEnv("FAL_KEY", "synthetic"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("visionQualityCheck", () => {
  it.each([
    ["the model is gone", async () => ({ ok: false, status: 404 })],
    ["the request times out", async () => { throw new DOMException("late", "TimeoutError"); }],
    ["the reply is not JSON", async () => says("looks fine to me")],
    ["the reply is broken JSON", async () => says("{text:}")],
    ["the verdict is incomplete", async () => says('{"text":false}')],
    ["the reply is cut off", async () => says(good, "length")],
    ["the reply is empty", async () => says("")],
  ])("does not accept the image when %s", async (_name, answer) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    const result = await visionQualityCheck(input);
    expect(result).toMatchObject({ ok: false, unchecked: true });
    expect(result.reason).toContain("image not checked");
  });
  it("accepts a clean verdict and rejects a bad one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => says(good)));
    expect(await visionQualityCheck(input)).toEqual({ ok: true });
    vi.stubGlobal("fetch", vi.fn(async () => says('{"text":true,"anatomy":false,"subject":true}')));
    expect(await visionQualityCheck(input)).toEqual({ ok: false, reason: "rendered text detected" });
  });
  it.each([
    ["another model answered", says(good, "stop", { model: "gpt-9" })], ["no model is named", says(good, "stop", { model: undefined })], ["usage is missing", says(good, "stop", { usage: undefined })],
    ["usage is negative", says(good, "stop", { usage: { prompt_tokens: -1, completion_tokens: 1 } })], ["the reply was cut off", says(good, "length")], ["the reply was refused", says(good, "content_filter")],
    ["the stop reason is new", says(good, "novel")], ["the verdict is unreadable", says("fine")],
  ])("a billed reply where %s is refused and never asked again", async (_name, reply) => {
    const fetchMock = vi.fn(async () => reply); vi.stubGlobal("fetch", fetchMock);
    expect(await visionQualityCheck(input)).toMatchObject({ ok: false, unchecked: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("ignores an override that cannot see, is unchecked, or belongs to another company", async () => {
    for (const name of ["claude-haiku-5-5", "gpt-9", "llama-3.3-70b-versatile"]) {
      vi.stubEnv("MEDIA_VISION_MODEL", name); const asked: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => { asked.push(JSON.parse(init.body).model); return says(good); }));
      expect(await visionQualityCheck(input)).toEqual({ ok: true }); expect(asked).toEqual(["gpt-6-luna"]);
    }
  });
  it("is skipped only when it is switched off", async () => {
    vi.stubEnv("MEDIA_VISION_QA", "0"); const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    expect(await visionQualityCheck(input)).toEqual({ ok: true, skipped: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("asks the next model when one gives no verdict, but accepts a rejection", async () => {
    const asked: string[] = [];
    const answer = (first: unknown) => vi.fn(async (_url: string, init: { body: string }) => { asked.push(JSON.parse(init.body).model); return asked.length === 1 ? first : says(good, "stop", { model: asked.at(-1) }); });
    vi.stubGlobal("fetch", answer({ ok: false, status: 404 }));
    expect(await visionQualityCheck(input)).toEqual({ ok: true });
    expect(asked).toEqual(["gpt-6-luna", "gpt-5.6-luna"]);
    asked.length = 0; vi.stubGlobal("fetch", answer(says('{"text":false,"anatomy":false,"subject":false}')));
    expect((await visionQualityCheck(input)).ok).toBe(false);
    expect(asked).toHaveLength(1);
  });
});

it("an unchecked illustration is not returned, and no second image is bought", async () => {
  const images = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    if (String(url).includes("fal.run")) { images(); return { ok: true, json: async () => ({ images: [{ url: "https://fal/i.jpg", content_type: "image/jpeg" }] }) }; }
    if (String(url).includes("openai")) return { ok: false, status: 404 };
    return { ok: true, arrayBuffer: async () => new Uint8Array(5000).buffer };
  }));
  const result = await generateLessonIllustration({ subjectFocus: "a leaf", subject: "SCIENCE", band: "4-8" });
  expect(result).toMatchObject({ ok: false, bytes: null, attempts: 1 });
  expect(images).toHaveBeenCalledTimes(1);
});
