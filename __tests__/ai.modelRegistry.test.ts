/** Model registry and the router's handling of replies that stopped early. Fake transports only. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
const log = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/openaiClient", () => ({ getOpenAIClientOrThrow: () => ({ chat: { completions: {
  // Like the real service, a reply names the model that was asked for.
  create: async (body: { model: string }, options: unknown) => ({ model: body.model, ...(await create(body, options)) }) } } }) }));
vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: vi.fn().mockResolvedValue({ allowed: true }) }));
vi.mock("@/lib/ai/interactionLog", () => ({ logAIInteraction: log }));

import { CHAT_ROUTE, MODEL_REGISTRY, chatStopIssue, estimateModelCostUsd, modelLifecycleWarnings, openChatRoute, outputLimitFields } from "@/lib/ai/modelRegistry";
import { breakerFor, resetBreakers } from "@/lib/ai/circuit-breaker";
import { routedCompletion } from "@/lib/ai/routedCompletion";

const messages = [{ role: "user" as const, content: "hello" }];
const reply = (finish_reason: string | undefined, content: string | null, refusal: string | null = null) =>
  ({ choices: [{ finish_reason, message: { content, refusal } }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
const tutor = { route: "/test", feature: "tutor" as const };

beforeEach(() => { vi.clearAllMocks(); log.mockResolvedValue(undefined); resetBreakers(); vi.stubEnv("GROQ_API_KEY", ""); vi.stubEnv("XAI_API_KEY", ""); vi.unstubAllGlobals(); });

describe("model registry", () => {
  it("routes only to validated models, and two of them outlast the next retirement", () => {
    for (const name of CHAT_ROUTE) expect(MODEL_REGISTRY[name].status).toBe("VALIDATED");
    expect(new Set(CHAT_ROUTE).size).toBe(CHAT_ROUTE.length);
    expect(openChatRoute("2027-01-14").length).toBeGreaterThanOrEqual(2);
  });
  it("drops a model from the route on its closing day", () => {
    expect(openChatRoute("2027-01-13")).toContain("gpt-4o-mini");
    expect(openChatRoute("2027-01-14")).toEqual(["gpt-6-luna", "gpt-5.6-luna"]);
  });
  it("warns before a retirement, and when a provider stops listing a model", () => {
    const today = modelLifecycleWarnings("2026-12-22");
    expect(today).toContainEqual(expect.objectContaining({ model: "gpt-4o-mini", severity: "HIGH", message: expect.stringContaining("closes on 2027-01-14") }));
    expect(today).toContainEqual(expect.objectContaining({ model: "tts-1", severity: "HIGH" }));
    expect(today).toContainEqual(expect.objectContaining({ message: expect.stringContaining("one provider") }));
    expect(modelLifecycleWarnings("2026-11-01").find(w => w.model === "gpt-4o-mini")?.severity).toBe("MEDIUM");
    expect(modelLifecycleWarnings("2026-08-01").some(w => w.model === "gpt-4o-mini")).toBe(false);
    const gone = modelLifecycleWarnings("2026-12-22", ["gpt-6-luna"]);
    expect(gone).toContainEqual(expect.objectContaining({ model: "gpt-6-luna", severity: "HIGH", message: expect.stringContaining("no longer listed") }));
    expect(gone).toContainEqual(expect.objectContaining({ message: expect.stringContaining("Only 1 chat model") }));
  });
  it("sends the right limit field, and an explicit effort to every reasoning model", () => {
    expect(outputLimitFields("gpt-4o-mini", 300)).toEqual({ max_tokens: 300 });
    expect(outputLimitFields("gpt-6-luna", 300)).toEqual({ max_completion_tokens: 300, reasoning_effort: "none" });
    expect(outputLimitFields("openai/gpt-oss-20b", 300)).toEqual({ max_completion_tokens: 300, reasoning_effort: "low" });
    expect(outputLimitFields("grok-4.3", 300)).toEqual({ max_completion_tokens: 300, reasoning_effort: "none" });
    expect(outputLimitFields("ft:unregistered", 300)).toEqual({ max_tokens: 300 });
  });
  it("prices each model by its own rate and an unknown model at the dearest", () => {
    for (const [name, m] of Object.entries(MODEL_REGISTRY)) expect(estimateModelCostUsd(name, 1e6, 1e6)).toBeCloseTo(m.input + m.output);
    expect(estimateModelCostUsd("ft:unregistered", 1e6, 1e6)).toBeCloseTo(18);
  });
  it("classifies why a reply stopped", () => {
    expect(chatStopIssue({ finish_reason: "stop", message: { content: "ok" } })).toBeNull();
    expect(chatStopIssue({ finish_reason: "length", message: { content: "half" } })).toBe("truncated");
    expect(chatStopIssue({ finish_reason: "content_filter", message: { content: "x" } })).toBe("refused");
    expect(chatStopIssue({ finish_reason: "stop", message: { content: null, refusal: "no" } })).toBe("refused");
    expect(chatStopIssue({ finish_reason: "stop", message: { content: "  " } })).toBe("empty");
    expect(chatStopIssue(undefined)).toBe("empty");
  });
  it("is the only place in lib and app that names a chat model, apart from these known files", () => {
    const names = /["'`](gpt-4o|gpt-6|llama-3|grok-\d|openai\/gpt-oss)[^"'`]*["'`]/;
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []);
    const found = [...files("lib"), ...files("app")].filter(f => names.test(readFileSync(f, "utf8"))).map(f => f.replaceAll("\\", "/")).sort();
    expect(found).toEqual(KNOWN);
  });
});
// The pinned provider call names its exact models on purpose: it may never use a substitute.
// The other two hold a comment, and a record of which model wrote an old lesson.
const KNOWN = ["lib/ai/modelRegistry.ts", "lib/ai/pinnedCompletion.ts", "lib/curriculum/generateLessonV2.ts", "lib/curriculum/v2/g7NativeLegacy.ts"];

describe("routedCompletion replies that stopped early", () => {
  it.each([["length", "{\"a\":", null, "truncated"], ["stop", "", null, "empty"], ["stop", null, "cannot help", "refused"]] as const)(
    "gives a JSON caller empty content for finish_reason %s", async (finish, content, refusal, issue) => {
      create.mockResolvedValue(reply(finish, content, refusal));
      const result = await routedCompletion({ messages, responseFormat: "json", aiUsage: tutor });
      expect(result).toMatchObject({ content: "", stopIssue: issue, inputTokens: 100, outputTokens: 20 });
      expect(() => JSON.parse(result.content)).toThrow();
      expect(result.estimatedCostUSD).toBeGreaterThan(0);
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ outputTokens: 20, metadata: { stopIssue: issue } }));
    });
  it("keeps a text caller's partial text but marks it", async () => {
    create.mockResolvedValue(reply("length", "The answer is"));
    expect(await routedCompletion({ messages })).toMatchObject({ content: "The answer is", stopIssue: "truncated" });
  });
  it("leaves a complete reply unmarked", async () => {
    create.mockResolvedValue(reply("stop", "Done."));
    const result = await routedCompletion({ messages, aiUsage: tutor });
    expect(result.content).toBe("Done."); expect(result.stopIssue).toBeUndefined();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ metadata: null }));
  });
  it("does not take the provider offline for cut-off replies", async () => {
    create.mockResolvedValue(reply("length", "half"));
    for (let i = 0; i < 6; i++) await routedCompletion({ messages });
    expect(breakerFor(CHAT_ROUTE[0]).getState()).toBe("CLOSED");
  });
  it("gives a JSON caller empty content, not an apology, when the provider is down", async () => {
    create.mockRejectedValue(new Error("404 model_not_found"));
    expect(await routedCompletion({ messages, responseFormat: "json" })).toMatchObject({ content: "", stopIssue: "unavailable" });
    expect((await routedCompletion({ messages })).content).toContain("having trouble connecting");
  });
  it("moves to the next model when one is retired, records it, and leaves the working model's breaker closed", async () => {
    create.mockImplementation(async (body: { model: string }) => { if (body.model === CHAT_ROUTE[0]) throw new Error("404 model_not_found"); return reply("stop", "ok"); });
    for (let i = 0; i < 6; i++) expect(await routedCompletion({ messages, aiUsage: tutor })).toMatchObject({ content: "ok", model: CHAT_ROUTE[1] });
    expect(log).toHaveBeenLastCalledWith(expect.objectContaining({ model: CHAT_ROUTE[1], fallbackUsed: true }));
    expect(breakerFor(CHAT_ROUTE[0]).getState()).toBe("OPEN");
    expect(breakerFor(CHAT_ROUTE[1]).getState()).toBe("CLOSED");
    // An open breaker skips the retired model: the sixth call went straight to the second model.
    expect(create.mock.calls.filter(([body]) => body.model === CHAT_ROUTE[0])).toHaveLength(5);
  });
  it("does not ask a second model after a complete, cut-off or refused reply", async () => {
    for (const r of [reply("stop", "ok"), reply("length", "half"), reply("stop", null, "no")]) { create.mockClear(); create.mockResolvedValue(r); await routedCompletion({ messages }); expect(create).toHaveBeenCalledTimes(1); }
  });
  it("shares one deadline between attempts", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-22T00:00:00Z"), toFake: ["Date"] });
    try {
      create.mockImplementation(async () => { vi.setSystemTime(Date.now() + 29_000); throw new Error("timeout"); });
      expect((await routedCompletion({ messages })).stopIssue).toBe("unavailable");
      expect(create).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
  it("never calls a closed or unvalidated model for a requested provider", async () => {
    vi.stubEnv("GROQ_API_KEY", "synthetic"); vi.stubEnv("XAI_API_KEY", "synthetic");
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock); create.mockResolvedValue(reply("stop", "ok"));
    for (const provider of ["grok", "groq", undefined]) expect((await routedCompletion({ messages, aiUsage: { ...tutor, provider } })).model).toBe(CHAT_ROUTE[0]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("falls back from an override to the route", async () => {
    create.mockImplementation(async (body: { model: string }) => { if (body.model === "ft:old") throw new Error("404"); return reply("stop", "ok"); });
    expect((await routedCompletion({ messages, modelOverride: "ft:old" })).model).toBe(CHAT_ROUTE[0]);
  });
  it("prices an override by the model that was used", async () => {
    create.mockResolvedValue(reply("stop", "ok"));
    expect((await routedCompletion({ messages, modelOverride: "gpt-4o" })).estimatedCostUSD).toBeCloseTo((100 * 2.5 + 20 * 10) / 1e6);
  });
});
