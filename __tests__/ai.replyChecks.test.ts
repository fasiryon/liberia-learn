/** Replies are used only when the right model answered, with usage and a normal end; anything uncertain is counted in the budget. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { openai, log } = vi.hoisted(() => ({ openai: vi.fn(), log: vi.fn() }));
vi.mock("@/lib/ai/openaiClient", () => ({ getOpenAIClientOrThrow: () => ({ chat: { completions: { create: openai } } }) }));
vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: vi.fn().mockResolvedValue({ allowed: true }) }));
vi.mock("@/lib/ai/interactionLog", () => ({ logAIInteraction: log }));

import { resetBreakers } from "@/lib/ai/circuit-breaker";
import { routedCompletion } from "@/lib/ai/routedCompletion";

const messages = [{ role: "user" as const, content: "What is 2 + 2?" }];
const usage = { route: "/test", feature: "tutor" as const };
const status = (code: number) => Object.assign(new Error("provider"), { status: code });
const next = { model: "gpt-5.6-luna", choices: [{ finish_reason: "stop", message: { content: "4" } }], usage: { prompt_tokens: 100, completion_tokens: 20 } };

beforeEach(() => { openai.mockReset(); log.mockReset(); log.mockResolvedValue(undefined); resetBreakers(); vi.stubEnv("GROQ_API_KEY", ""); vi.stubEnv("XAI_API_KEY", ""); });

it("after gpt-4o-mini closes, two checked models remain and it is never asked", async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-14T00:00:00Z")); openai.mockRejectedValue(status(503));
  await routedCompletion({ messages, modelOverride: "gpt-4o-mini", aiUsage: usage });
  expect(openai.mock.calls.map(c => c[0].model)).toEqual(["gpt-6-luna", "gpt-5.6-luna"]); vi.useRealTimers();
});
describe("every dispatch is accounted for", () => {
  const good = { model: "gpt-6-luna", choices: [{ finish_reason: "stop", message: { content: "4" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } };
  it.each([
    ["another model answered", { ...good, model: "gpt-9" }, "served_model_mismatch"], ["no model name", { ...good, model: undefined }, "served_model_mismatch"],
    ["no usage", { ...good, usage: undefined }, "usage_missing"], ["negative usage", { ...good, usage: { prompt_tokens: -1, completion_tokens: 5 } }, "usage_missing"],
    ["no stop reason", { ...good, choices: [{ message: { content: "4" } }] }, null], ["unknown stop reason", { ...good, choices: [{ finish_reason: "new", message: { content: "4" } }] }, null],
  ])("%s: the content is withheld, nothing is sent again, and a cost is recorded", async (_label, reply, code) => {
    openai.mockResolvedValue(reply);
    const text = await routedCompletion({ messages, aiUsage: usage });
    expect(text).toMatchObject({ stopIssue: "unverified" }); expect(text.content).toContain("trouble connecting"); expect(text.estimatedCostUSD).toBeGreaterThan(0);
    expect(openai).toHaveBeenCalledTimes(1);
    if (code) expect(log.mock.calls[0][0].metadata.attempts).toEqual([{ model: "gpt-6-luna", code, maxCostUSD: expect.any(Number) }]);
    expect((await routedCompletion({ messages, responseFormat: "json", aiUsage: usage })).content).toBe("");
  });
  it("a model that keeps drifting is left out after five replies, so the next one answers", async () => {
    openai.mockImplementation(async ({ model }) => ({ ...good, model: model === "gpt-6-luna" ? "gpt-9" : model }));
    for (let i = 0; i < 5; i++) expect((await routedCompletion({ messages, aiUsage: usage })).stopIssue).toBe("unverified");
    expect(await routedCompletion({ messages, aiUsage: usage })).toMatchObject({ content: "4", model: "gpt-5.6-luna" });
  });
  it("an unknown, unchecked or closed override is never sent", async () => {
    openai.mockResolvedValue(good);
    for (const modelOverride of ["gpt-9", "grok-4.3", "grok-3"]) await routedCompletion({ messages, modelOverride, aiUsage: usage });
    expect(openai.mock.calls.map(c => c[0].model)).toEqual(["gpt-6-luna", "gpt-6-luna", "gpt-6-luna"]);
  });
  it("turns off SDK retries and records each failed attempt by code, with its possible cost and no provider text", async () => {
    openai.mockRejectedValueOnce(Object.assign(new Error("SECRET prompt text"), { status: 503 })).mockResolvedValue(next); 
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await routedCompletion({ messages, aiUsage: usage });
    expect(openai.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
    expect(log.mock.calls[0][0].metadata.attempts).toEqual([{ model: "gpt-6-luna", code: "http_503", maxCostUSD: expect.any(Number) }]);
    expect(JSON.stringify([warn.mock.calls, log.mock.calls])).not.toContain("SECRET"); warn.mockRestore();
  });
});
describe("the budget sees uncertain cost", () => {
  const logged = () => log.mock.calls.at(-1)![0];
  it("an outage everywhere records the possible cost of every attempt; a definite refusal costs nothing", async () => {
    openai.mockRejectedValue(status(503));
    const result = await routedCompletion({ messages, aiUsage: usage });
    const expected = logged().metadata.attempts.reduce((n: number, a: { maxCostUSD: number }) => n + a.maxCostUSD, 0);
    expect(logged().metadata.attempts.length).toBeGreaterThan(1); expect(expected).toBeGreaterThan(0);
    expect(logged()).toMatchObject({ estimatedCostUSD: expected, provider: "openai" }); expect(result.estimatedCostUSD).toBe(expected);
    resetBreakers(); openai.mockRejectedValue(status(401)); await routedCompletion({ messages, aiUsage: usage });
    expect(logged().estimatedCostUSD).toBe(0);
  });
  it("a fallback answer carries its own cost plus the first model's possible cost, once", async () => {
    openai.mockRejectedValueOnce(status(503)).mockResolvedValue(next);
    await routedCompletion({ messages, aiUsage: usage });
    expect(logged().metadata.attempts).toHaveLength(1);
    expect(logged().estimatedCostUSD).toBeCloseTo(logged().metadata.attempts[0].maxCostUSD + 100 * 0.2e-6 + 20 * 1.2e-6, 12);
  });
  it("an unverified reply is charged once, at its maximum", async () => {
    openai.mockResolvedValue({ model: "gpt-9", choices: [{ finish_reason: "stop", message: { content: "4" } }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
    await routedCompletion({ messages, aiUsage: usage });
    expect(logged().estimatedCostUSD).toBe(logged().metadata.attempts[0].maxCostUSD);
  });
  it("the uncertain cost is stored before the caller gets the answer", async () => {
    let stored = false; log.mockImplementation(() => new Promise<void>(done => setTimeout(() => { stored = true; done(); }, 5)));
    openai.mockRejectedValueOnce(status(503)).mockResolvedValue(next);
    await routedCompletion({ messages, aiUsage: usage }); expect(stored).toBe(true);
  });
});
