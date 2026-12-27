import { beforeEach, describe, expect, it, vi } from "vitest";

/** A small stand-in for the two tables, with the two unique rules that the real database enforces. */
const db = vi.hoisted(() => ({ calls: [] as any[], costs: [] as any[] }));
const { ask, askPinned, budget, event } = vi.hoisted(() => ({ ask: vi.fn(), askPinned: vi.fn(), budget: vi.fn(), event: vi.fn() }));
vi.mock("@/lib/db", () => {
  const taken = () => Object.assign(new Error("unique"), { code: "P2002", meta: { target: ["dedupeKey"] } });
  return { prisma: {
    aIInteraction: {
      create: async ({ data }: any) => {
        if (data.dedupeKey && db.calls.some((row) => row.dedupeKey === data.dedupeKey)) throw taken();
        const row = { id: `call-${db.calls.length + 1}`, ...data }; db.calls.push(row); return row;
      },
      findFirst: async ({ where }: any) => db.calls.find((row) => row.dedupeKey === where.dedupeKey) ?? null,
    },
    aiInteractionLog: { create: async ({ data }: any) => {
      if (db.costs.some((row) => row.aiInteractionId === data.aiInteractionId)) throw taken();
      db.costs.push(data); return data;
    } },
  } };
});
vi.mock("@/lib/events/logLearningEvent", () => ({ logLearningEvent: event }));
vi.mock("@/lib/ai/budgetGuard", () => ({ checkBudget: budget }));
vi.mock("@/lib/ai/pinnedCompletion", async (original) => ({ ...await original<object>(), completePinned: askPinned }));
vi.mock("@/lib/ai/openaiClient", () => ({ getOpenAIClientOrThrow: () => ({ chat: { completions: { create: ask } } }) }));

import { logAIInteraction } from "@/lib/ai/interactionLog";
import { routedCompletion, type RouterOptions } from "@/lib/ai/routedCompletion";

/** The figure that the daily and monthly caps add up. */
const counted = () => db.costs.reduce((sum, row) => sum + row.estimatedCostUSD, 0);
const saved = (rows: number) => vi.waitFor(() => expect(db.costs).toHaveLength(rows));
const request = (usage: Partial<NonNullable<RouterOptions["aiUsage"]>>): RouterOptions => ({
  messages: [{ role: "user", content: "Write one part of the lesson" }],
  aiUsage: { route: "test.job", feature: "curriculum", ...usage },
});

describe("every paid AI call counts towards the caps", () => {
  beforeEach(() => {
    vi.clearAllMocks(); db.calls.length = 0; db.costs.length = 0;
    delete process.env.GROQ_API_KEY; delete process.env.XAI_API_KEY;
    event.mockResolvedValue(null); budget.mockResolvedValue({ allowed: true });
    ask.mockImplementation(async ({ model }: any) => ({ model, choices: [{ message: { content: "part" }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 2000 } }));
  });

  it("three calls in one job leave three costs, all traceable to the job", async () => {
    const replies = [];
    for (let i = 0; i < 3; i++) replies.push(await routedCompletion(request({ generationCorrelationId: "job-1" })));
    await saved(3);
    expect(replies[0].estimatedCostUSD).toBeGreaterThan(0);
    expect(counted()).toBeCloseTo(replies.reduce((sum, reply) => sum + reply.estimatedCostUSD, 0), 10);
    expect(db.calls.map((row) => row.generationCorrelationId)).toEqual(["job-1", "job-1", "job-1"]);
    expect(new Set(replies.map((reply) => reply.callKey)).size).toBe(3);
  });

  it("the same request object used twice is two calls", async () => {
    const again = request({});
    await routedCompletion(again); await routedCompletion(again);
    await saved(2);
  });

  it("a request that is sent again under its own key is paid again, and its activity event keeps that key", async () => {
    await routedCompletion(request({ feature: "tutor", dedupeKey: "offline-question-1" }));
    await routedCompletion(request({ feature: "tutor", dedupeKey: "offline-question-1" }));
    await saved(2);
    expect(event.mock.calls.map(([input]) => input.dedupeKey)).toEqual(["offline-question-1", "offline-question-1"]);
  });

  it("a caller's own record of the same call does not count it twice", async () => {
    const reply = await routedCompletion(request({ generationCorrelationId: "job-1" }));
    await saved(1);
    await logAIInteraction({ route: "test.job", feature: "curriculum", estimatedCostUSD: reply.estimatedCostUSD, generationCorrelationId: "job-1", callKey: reply.callKey, durable: true });
    expect(db.calls).toHaveLength(1); expect(counted()).toBeCloseTo(reply.estimatedCostUSD, 10);
  });

  it("a failed call to one fixed provider leaves one cost, and the retry leaves its own", async () => {
    const failure = new Error("provider_usage_missing");
    askPinned.mockRejectedValueOnce(failure).mockResolvedValueOnce({ content: "{}", tier: "smart", model: "claude-sonnet-5-5", inputTokens: 20, outputTokens: 10, estimatedCostUSD: 0.00014 });
    const pinned = { ...request({ generationCorrelationId: "job-1", dedupeKey: "step-1" }), provider: "anthropic" as const };
    await expect(routedCompletion(pinned)).rejects.toBe(failure);
    await saved(1);
    const possible = counted();
    expect(possible).toBeGreaterThan(0);
    expect(db.calls[0].metadata.attempts).toEqual([expect.objectContaining({ code: "usage_missing", maxCostUSD: possible })]);
    await routedCompletion(pinned);
    await saved(2);
    expect(counted()).toBeCloseTo(possible + 0.00014, 10);
    expect(new Set(db.calls.map((row) => row.dedupeKey)).size).toBe(2);
  });

  it("a call stopped by the cap does not hide a later paid call of the same job", async () => {
    budget.mockResolvedValueOnce({ allowed: false, fallbackReason: "daily_cap_reached" });
    expect((await routedCompletion(request({ generationCorrelationId: "job-1" }))).budgetBlocked).toBe(true);
    const reply = await routedCompletion(request({ generationCorrelationId: "job-1" }));
    await saved(2);
    expect(counted()).toBeCloseTo(reply.estimatedCostUSD, 10);
  });
});
