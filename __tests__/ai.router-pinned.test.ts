/** One router, two promises: the shared route may try another model, and a pinned provider never does. Fake transports only. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const shared = vi.hoisted(() => vi.fn());
const pinned = vi.hoisted(() => vi.fn());
const log = vi.hoisted(() => vi.fn());
const budget = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/openaiClient", () => ({ getOpenAIClientOrThrow: () => ({ chat: { completions: { create: shared } } }) }));
vi.mock("@/lib/ai/pinnedCompletion", () => ({ completePinned: pinned }));
vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: budget }));
vi.mock("@/lib/ai/interactionLog", () => ({ logAIInteraction: log }));

import { resetBreakers } from "@/lib/ai/circuit-breaker";
import { CHAT_ROUTE } from "@/lib/ai/modelRegistry";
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
  it.each([["truncated", "truncated"], ["refused", "refused"], ["empty", "empty"], ["incomplete", "unverified"]])("with a pin, a reply that is %s gives a JSON caller nothing to parse and keeps its cost", async (unusable, stopIssue) => {
    pinned.mockResolvedValue({ ...answer, content: '{"half":', unusable });
    const result = await routedCompletion({ messages, provider: "anthropic", responseFormat: "json", aiUsage });
    expect(result).toMatchObject({ content: "", stopIssue, estimatedCostUSD: 0.00014 }); expect(result).not.toHaveProperty("unusable"); expect(shared).not.toHaveBeenCalled();
  });
});
