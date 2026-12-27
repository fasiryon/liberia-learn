import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ anthropic: vi.fn(), openai: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class {
  messages = { create: mocks.anthropic };
} }));
vi.mock("openai", () => ({ default: class { chat = { completions: { create: mocks.openai } }; } }));
import { PINNED_MODELS, PinnedModelMismatch, completePinned, isPinnedProvider, matchesPinnedModel } from "@/lib/ai/pinnedCompletion";
afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ANTHROPIC_API_KEY", "fixture-only");
  vi.stubEnv("OPENAI_API_KEY", "fixture-only");
  vi.stubEnv("XAI_API_KEY", "fixture-only");
});

describe("pinned curriculum providers", () => {
  it("accepts only the exact pinned name: no dated variant, sibling, retired model or other family", () => {
    expect(matchesPinnedModel("openai", "gpt-6-luna")).toBe(true); expect(matchesPinnedModel("anthropic", "claude-sonnet-5-5")).toBe(true);
    for (const other of ["gpt-6-luna-2026-09-01", "gpt-6", "gpt-4o-mini-2024-07-18", "claude-sonnet-5-5"]) expect(matchesPinnedModel("openai", other)).toBe(false);
    for (const other of ["claude-sonnet-4-20250514", "claude-sonnet-5-6", "gpt-6-luna"]) expect(matchesPinnedModel("anthropic", other)).toBe(false);
  });
  it("sends each model only the settings it accepts", async () => {
    mocks.anthropic.mockResolvedValue({ model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 1, output_tokens: 1 } });
    mocks.openai.mockResolvedValue({ model: "gpt-6-luna", choices: [{ finish_reason: "stop", message: { content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    const call = { messages: [{ role: "user" as const, content: "x" }], maxTokens: 50, temperature: 0.2 };
    await completePinned({ provider: "anthropic", ...call }); await completePinned({ provider: "openai", ...call });
    const [claude, gpt] = [mocks.anthropic.mock.calls[0][0], mocks.openai.mock.calls[0][0]];
    expect(claude).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 50, thinking: { type: "between_tools" }, output_config: { effort: "high" } });
    expect(gpt).toMatchObject({ model: "gpt-6-luna", max_completion_tokens: 50, reasoning_effort: "none" });
    for (const field of ["temperature", "top_p", "top_k"]) expect(claude).not.toHaveProperty(field);
    expect(gpt).not.toHaveProperty("max_tokens");
  });
  it("refuses an inactive or removed provider before any call, even with its key present", async () => {
    vi.stubEnv("GROQ_API_KEY", "fixture-only");
    await expect(completePinned({ provider: "grok", messages: [{ role: "user", content: "x" }] })).rejects.toThrow("provider_pin_inactive:grok");
    await expect(completePinned({ provider: "groq" as never, messages: [{ role: "user", content: "x" }] })).rejects.toThrow("provider_pin_invalid");
    expect(isPinnedProvider("groq")).toBe(false); expect(PINNED_MODELS).not.toHaveProperty("groq");
  });
  it("adapts Claude messages and reports provider usage", async () => {
    mocks.anthropic.mockResolvedValue({ model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text: '{"draft":true}' }], usage: { input_tokens: 20, output_tokens: 10 } });
    const result = await completePinned({ provider: "anthropic", messages: [{ role: "system", content: "draft only" }, { role: "user", content: "generate" }], maxTokens: 50 });
    expect(result).toMatchObject({ content: '{"draft":true}', model: "claude-sonnet-5-5", inputTokens: 20, outputTokens: 10 });
    expect(result.estimatedCostUSD).toBeCloseTo(20 * 2 / 1e6 + 10 * 10 / 1e6);
    expect(mocks.anthropic.mock.calls[0][0]).toMatchObject({ system: "draft only", messages: [{ role: "user", content: "generate" }], max_tokens: 50 });
    expect(mocks.openai).not.toHaveBeenCalled();
  });
  it.each(["anthropic", "openai"] as const)("refuses %s when its own key is missing", async provider => {
    vi.stubEnv(({ anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" })[provider], "");
    await expect(completePinned({ provider, messages: [{ role: "user", content: "x" }] })).rejects.toThrow("provider_key_missing");
    expect(mocks.anthropic).not.toHaveBeenCalled();
    expect(mocks.openai).not.toHaveBeenCalled();
  });
  it("does not fall back after a pinned provider error", async () => {
    mocks.anthropic.mockRejectedValue(new Error("fixture failure"));
    await expect(completePinned({ provider: "anthropic", messages: [{ role: "user", content: "x" }] })).rejects.toThrow("fixture failure");
    expect(mocks.openai).not.toHaveBeenCalled();
  });
  it("preserves explicit OpenAI selection even when a Groq key is configured", async () => {
    vi.stubEnv("GROQ_API_KEY", "fixture-only");
    mocks.openai.mockResolvedValue({ model: "gpt-6-luna", choices: [{ finish_reason: "stop", message: { content: "draft" } }], usage: { prompt_tokens: 2, completion_tokens: 3 } });
    expect(await completePinned({ provider: "openai", messages: [{ role: "user", content: "x" }] })).toMatchObject({ model: "gpt-6-luna", content: "draft" });
  });
  it.each([
    ["max_tokens", "cut", "truncated"], ["model_context_window_exceeded", "cut", "truncated"], ["refusal", "no", "refused"], ["end_turn", " ", "empty"],
    ["pause_turn", "half", "incomplete"], ["stop", "x", "incomplete"], ["length", "x", "incomplete"], ["a_future_reason", "x", "incomplete"], [undefined, "x", "incomplete"], ["end_turn", "ok", undefined],
  ])("Claude stop reason %s with content %j: keeps the billed usage and says why the content is unusable (%s)", async (stop_reason, text, unusable) => {
    mocks.anthropic.mockResolvedValue({ model: "claude-sonnet-5-5", stop_reason, content: [{ type: "text", text }], usage: { input_tokens: 20, output_tokens: 10 } });
    const result = await completePinned({ provider: "anthropic", messages: [{ role: "user", content: "x" }] });
    expect([result.unusable, result.inputTokens, result.outputTokens]).toEqual([unusable, 20, 10]);
  });
  it.each([
    [{ finish_reason: "length", message: { content: "cut" } }, "truncated"], [{ finish_reason: "content_filter", message: { content: "" } }, "refused"],
    [{ finish_reason: "stop", message: { content: null, refusal: "no" } }, "refused"], [{ finish_reason: "stop", message: { content: "" } }, "empty"],
    [{ finish_reason: "tool_calls", message: { content: "x" } }, "incomplete"], [{ finish_reason: "end_turn", message: { content: "x" } }, "incomplete"], [{ finish_reason: "stop_sequence", message: { content: "x" } }, "incomplete"], [undefined, "incomplete"],
  ])("OpenAI choice %j is unusable: %s", async (choice, unusable) => {
    mocks.openai.mockResolvedValue({ model: "gpt-6-luna", choices: choice ? [choice] : [], usage: { prompt_tokens: 2, completion_tokens: 3 } });
    expect(await completePinned({ provider: "openai", messages: [{ role: "user", content: "x" }] })).toMatchObject({ unusable, inputTokens: 2, outputTokens: 3 });
  });
  it.each(["anthropic", "openai"] as const)("%s: a wrong or missing model name is reported before usage or content is read", async provider => {
    for (const model of ["another-model", undefined, 7]) for (const rest of [{}, { usage: { input_tokens: -1 } }, { content: "broken", choices: null }]) {
      mocks[provider].mockResolvedValue({ model, ...rest });
      await expect(completePinned({ provider, messages: [{ role: "user", content: "x" }] })).rejects.toThrow(PinnedModelMismatch);
    }
  });
  it("refuses malformed usage instead of treating it as free", async () => {
    mocks.anthropic.mockResolvedValue({ model: "claude-sonnet-5-5", content: [{ type: "text", text: "draft" }] });
    await expect(completePinned({ provider: "anthropic", messages: [{ role: "user", content: "x" }] })).rejects.toThrow("provider_usage_missing");
  });
});
