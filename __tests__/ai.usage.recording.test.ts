import { beforeEach, describe, expect, it, vi } from "vitest";

const mockCheckBudget = vi.hoisted(() => vi.fn());
const mockLogAIInteraction = vi.hoisted(() => vi.fn());
const mockCreateCompletion = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/budgetGuard", () => {
  return {
    checkBudget: mockCheckBudget,
  };
});

vi.mock("@/lib/ai/interactionLog", () => {
  return {
    logAIInteraction: mockLogAIInteraction,
  };
});

vi.mock("@/lib/ai/openaiClient", () => {
  return {
    getOpenAIClientOrThrow: () => ({
      chat: {
        completions: {
          create: mockCreateCompletion,
        },
      },
    }),
  };
});

import { routedCompletion } from "@/lib/ai/router";

describe("routedCompletion AI usage recording", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLogAIInteraction.mockResolvedValue(undefined);
    delete process.env.GROQ_API_KEY;
    delete process.env.XAI_API_KEY;
    vi.unstubAllGlobals();
  });

  it("records AI usage after a successful completion", async () => {
    mockCheckBudget.mockResolvedValue({
      allowed: true,
      remaining: 3,
      dailyUsed: 2,
      dailyCap: 5,
      monthlyUsed: 10,
      monthlyCap: 100,
    });
    mockCreateCompletion.mockResolvedValue({
      choices: [{ message: { content: "{\"answer\":\"ok\"}" } }],
      usage: { prompt_tokens: 120, completion_tokens: 30 },
    });

    const result = await routedCompletion({
      messages: [{ role: "user", content: "Explain fractions" }],
      aiUsage: {
        route: "/api/student/tutor",
        feature: "tutor",
        schoolId: "school-1",
        userId: "user-1",
        subject: "Mathematics",
        strandKey: "fractions",
        requestType: "explain",
      },
    });

    expect(result.model).toBe("gpt-6-luna");
    expect(mockLogAIInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        route: "/api/student/tutor",
        feature: "tutor",
        schoolId: "school-1",
        userId: "user-1",
        inputTokens: 120,
        outputTokens: 30,
        model: "gpt-6-luna",
        tier: expect.any(String),
      })
    );
  });

  it("records a budget-guard fallback without calling the provider", async () => {
    mockCheckBudget.mockResolvedValue({
      allowed: false,
      remaining: 0,
      dailyUsed: 5,
      dailyCap: 5,
      monthlyUsed: 40,
      monthlyCap: 100,
      fallbackReason: "daily_cap_reached",
    });

    const result = await routedCompletion({
      messages: [{ role: "user", content: "Explain decimals" }],
      aiUsage: {
        route: "/api/student/tutor",
        feature: "tutor",
        schoolId: "school-1",
        userId: "user-1",
        budgetFallbackContent: "{\"answer\":\"limited\"}",
      },
    });

    expect(result.budgetBlocked).toBe(true);
    expect(mockCreateCompletion).not.toHaveBeenCalled();
    expect(mockLogAIInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: "tutor",
        model: "budget_guard",
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUSD: 0,
        fallbackUsed: true,
      })
    );
  });

  it("creates one deterministic curriculum correlation and resolves prompt lineage", async () => {
    mockCheckBudget.mockResolvedValue({ allowed: true, remaining: 1 });
    mockCreateCompletion.mockResolvedValue({
      choices: [{ message: { content: "{}" } }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    });
    const result = await routedCompletion({
      messages: [{ role: "user", content: "Generate a lesson" }],
      aiUsage: {
        route: "curriculum.test",
        feature: "curriculum",
        promptKey: "lesson.deep",
      },
    });
    expect(result.generationCorrelationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(mockLogAIInteraction).toHaveBeenCalledWith(
      expect.objectContaining({
        generationCorrelationId: result.generationCorrelationId,
        promptKey: "lesson.deep",
        // Current lesson.deep is 3.0.1 (3.0.0 with mis-decoded text repaired); 3.0.0 stays archived.
        promptVersion: "3.0.1",
        promptHash: "a1429afcc6c371d74386a64feb22c601328df465242feb0569efb9ec5dcd934d",
      }),
    );
  });
});
