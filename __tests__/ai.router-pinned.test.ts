/** One router, two promises: the shared route may try another model, and a pinned provider never does. Fake transports only. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => vi.fn());
const pinned = vi.hoisted(() => vi.fn());
const log = vi.hoisted(() => vi.fn());
const budget = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/openaiClient", () => ({ getOpenAIClientOrThrow: () => ({ chat: { completions: { create: shared } } }) }));
vi.mock("@/lib/ai/pinnedCompletion", async (original) => ({ ...await original<object>(), completePinned: pinned }));
vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: budget }));
vi.mock("@/lib/ai/interactionLog", () => ({ logAIInteraction: log }));

import { resetBreakers } from "@/lib/ai/circuit-breaker";
import { CHAT_ROUTE, MODEL_REGISTRY } from "@/lib/ai/modelRegistry";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { routedCompletion } from "@/lib/ai/routedCompletion";

const messages = [{ role: "user" as const, content: "hello" }];
const aiUsage = { route: "/test", feature: "curriculum" as const };
const answer = { content: "{}", tier: "smart", model: "claude-sonnet-5-5", inputTokens: 20, outputTokens: 10, estimatedCostUSD: 0.00014 };
beforeEach(() => { vi.resetAllMocks(); budget.mockResolvedValue({ allowed: true }); log.mockResolvedValue(undefined); resetBreakers(); vi.stubEnv("GROQ_API_KEY", ""); vi.stubEnv("XAI_API_KEY", ""); });

describe("the router", () => {
  it("without a pin, asks the next model when the first gives no reply", async () => {
    shared.mockRejectedValueOnce(Object.assign(new Error("closed"), { status: 404 }))
      .mockImplementation(async (body: { model: string }) => ({ model: body.model, choices: [{ finish_reason: "stop", message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    expect(await routedCompletion({ messages })).toMatchObject({ content: "ok", model: CHAT_ROUTE[1] });
    expect(shared).toHaveBeenCalledTimes(2); expect(pinned).not.toHaveBeenCalled();
  });
  it("with a pin, asks that provider once and records it as asked, not as a substitute", async () => {
    pinned.mockResolvedValue(answer);
    expect(await routedCompletion({ messages, provider: "anthropic", aiUsage })).toMatchObject({ content: "{}", model: "claude-sonnet-5-5", estimatedCostUSD: 0.00014 });
    expect(pinned).toHaveBeenCalledTimes(1); expect(pinned.mock.calls[0][0]).toMatchObject({ provider: "anthropic" }); expect(shared).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ model: "claude-sonnet-5-5", fallbackUsed: false }));
  });
  it("with a pin, a failure is thrown and no other model is asked", async () => {
    pinned.mockRejectedValue(new Error("provider_model_mismatch:anthropic"));
    await expect(routedCompletion({ messages, provider: "anthropic", aiUsage })).rejects.toThrow("provider_model_mismatch:anthropic");
    expect(pinned).toHaveBeenCalledTimes(1); expect(shared).not.toHaveBeenCalled();
  });
  it.each([
    ["a timeout", new Error("Request timed out after 30000 ms."), "timeout"],
    ["a reply without usage", new Error("provider_usage_missing"), "usage_missing"],
    ["a server error", Object.assign(new Error("busy"), { status: 500 }), "http_500"],
    ["another model's reply", new Error("provider_model_mismatch:anthropic"), "served_model_mismatch"],
  ])("with a pin, %s is recorded at its highest cost before the error is passed on", async (_label, failure, code) => {
    pinned.mockRejectedValue(failure);
    await expect(routedCompletion({ messages, provider: "anthropic", maxTokens: 1000, aiUsage })).rejects.toBe(failure);
    expect(log).toHaveBeenCalledTimes(1); const row = log.mock.calls[0][0];
    expect(row).toMatchObject({ provider: "anthropic", fallbackUsed: false, metadata: { attempts: [{ code, maxCostUSD: row.estimatedCostUSD }] } });
    const rate = Math.max(...(code === "served_model_mismatch" ? Object.values(MODEL_REGISTRY) : [PINNED_MODELS.anthropic]).map((m) => m.output));
    expect(row.estimatedCostUSD).toBeGreaterThan(1000 * rate / 1e6);
  });
  it("with a pin, a refusal by the provider is recorded without a cost, and a call that was never sent is not recorded", async () => {
    pinned.mockRejectedValueOnce(Object.assign(new Error("limit"), { status: 429 })).mockRejectedValueOnce(new Error("provider_key_missing:anthropic"));
    await expect(routedCompletion({ messages, provider: "anthropic", aiUsage })).rejects.toThrow("limit");
    expect(log).toHaveBeenCalledTimes(1); expect(log.mock.calls[0][0]).toMatchObject({ estimatedCostUSD: 0 });
    await expect(routedCompletion({ messages, provider: "anthropic", aiUsage })).rejects.toThrow("provider_key_missing"); expect(log).toHaveBeenCalledTimes(1);
  });
  it("with a pin, a failure and then a success under one job ID leave two rows, and both costs count", async () => {
    const rows = new Map<string, number>(); // the table keeps one row per key: the call's own key, else the job's ID
    log.mockImplementation(async (row: { callKey?: string | null; generationCorrelationId: string; estimatedCostUSD: number }) => { const key = row.callKey ?? row.generationCorrelationId; if (!rows.has(key)) rows.set(key, row.estimatedCostUSD); });
    const job = { ...aiUsage, generationCorrelationId: "job-1" }, failure = new Error("provider_usage_missing");
    pinned.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure).mockResolvedValue(answer);
    for (let n = 0; n < 2; n++) await expect(routedCompletion({ messages, provider: "anthropic", aiUsage: job })).rejects.toBe(failure);
    await routedCompletion({ messages, provider: "anthropic", aiUsage: job });
    expect(rows.size).toBe(3); expect([...rows.values()].at(-1)).toBe(answer.estimatedCostUSD); expect([...rows.values()].every((cost) => cost > 0)).toBe(true);
    expect(log.mock.calls.every(([row]) => row.generationCorrelationId === "job-1")).toBe(true);
  });
  it("with a pin, a cost record that cannot be saved does not hide the first error", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    pinned.mockRejectedValue(new Error("provider_usage_missing")); log.mockRejectedValue(new Error("no database"));
    await expect(routedCompletion({ messages, provider: "anthropic", aiUsage })).rejects.toThrow("provider_usage_missing"); expect(said).toHaveBeenCalledTimes(1); said.mockRestore();
  });
  it.each([["truncated", "truncated"], ["refused", "refused"], ["empty", "empty"], ["incomplete", "unverified"]])("with a pin, a reply that is %s gives a JSON caller nothing to parse and keeps its cost", async (unusable, stopIssue) => {
    pinned.mockResolvedValue({ ...answer, content: '{"half":', unusable });
    const result = await routedCompletion({ messages, provider: "anthropic", responseFormat: "json", aiUsage });
    expect(result).toMatchObject({ content: "", stopIssue, estimatedCostUSD: 0.00014 }); expect(result).not.toHaveProperty("unusable"); expect(shared).not.toHaveBeenCalled();
  });
});
