import { beforeEach, describe, expect, it, vi } from "vitest";

// groundedAnswerService calls hybridRetrieve (not retrieveRelevantChunks directly).
// Mock hybridRetrieve so tests control the chunk set without touching the real DB.
const mockHybridRetrieve = vi.hoisted(() => vi.fn());
const mockRoutedCompletion = vi.hoisted(() => vi.fn());
const mockGetCachedValue = vi.hoisted(() => vi.fn());
const mockSetCachedValue = vi.hoisted(() => vi.fn());
const mockBuildAiCacheKey = vi.hoisted(() => vi.fn(() => "cache-key"));
const mockHashCacheQuery = vi.hoisted(() => vi.fn(() => "query-hash"));
const mockModerateText = vi.hoisted(() =>
  vi.fn(async (): Promise<{ verdict: "SAFE" | "UNSAFE" | "UNCERTAIN"; reason?: string }> => ({
    verdict: "SAFE",
  }))
);
const mockEnqueueEscalation = vi.hoisted(() => vi.fn(async () => ({ id: "escalation-1" })));

vi.mock("@/lib/ai/rag/hybridRetrieval", () => ({
  hybridRetrieve: mockHybridRetrieve,
}));

vi.mock("@/lib/ai/routedCompletion", () => ({
  routedCompletion: mockRoutedCompletion,
}));

vi.mock("@/lib/ai/cache", () => ({
  getCachedValue: mockGetCachedValue,
  setCachedValue: mockSetCachedValue,
  buildAiCacheKey: mockBuildAiCacheKey,
  hashCacheQuery: mockHashCacheQuery,
}));

// NR-9.5: moderateText internally calls @/lib/ai/routedCompletion too, which
// is already mocked above for the tutor's own answer generation. Mocking
// moderation separately keeps it from consuming that queue and breaking
// call-count assertions on mockRoutedCompletion.
vi.mock("@/lib/agents/moderation", () => ({
  moderateText: mockModerateText,
}));
vi.mock("@/lib/agents/escalation", () => ({
  enqueueEscalation: mockEnqueueEscalation,
}));

import {
  answerGroundedQuestion,
  normalizeGroundedSourceType,
} from "@/lib/ai/rag/groundedAnswerService";

describe("answerGroundedQuestion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCachedValue.mockReturnValue(null);
    mockModerateText.mockResolvedValue({ verdict: "SAFE" });
  });

  const lesson = { id: "chunk-1", sourceType: "curriculum_content", sourceId: "lesson-1", title: "Fractions", content: "Teacher note: the answer is one half.".repeat(3), chunkIndex: 0,
    subject: "MATH", grade: 7, schoolId: "school-1", scope: "SCHOOL", sourceLabel: "Lesson", similarity: 0.95, rankingScore: 0.95 };
  it.each(["GUARDIAN", "DISTRICT_ADMIN", "MOE_OFFICIAL", "MOE_SUPER_ADMIN", "MOE_DISTRICT_ADMIN"] as const)("%s gets no answer from the lesson index, from given passages or from the cache", async (role) => {
    mockHybridRetrieve.mockResolvedValue([lesson]);
    mockGetCachedValue.mockReturnValue({ answer: "Teacher note" });
    for (const chunks of [undefined, [lesson]]) {
      const result = await answerGroundedQuestion({ question: "How do I help with fractions?", schoolId: "school-1", role, ...(chunks ? { chunks: chunks as any } : {}) });
      expect(result).toMatchObject({ hadFallback: true, retrievalWeak: true, sources: [], citations: [], fallbackReason: "no_sources_for_role" });
      expect(JSON.stringify(result)).not.toContain("Teacher note");
    }
    expect(mockHybridRetrieve).not.toHaveBeenCalled();
    expect(mockRoutedCompletion).not.toHaveBeenCalled();
  });
  it.each(["TEACHER", "ADMIN"] as const)("%s still searches the lesson index", async (role) => {
    mockHybridRetrieve.mockResolvedValue([]);
    await answerGroundedQuestion({ question: "How do I teach fractions?", schoolId: "school-1", role });
    expect(mockHybridRetrieve).toHaveBeenCalledOnce();
  });

  it("falls back safely when retrieved chunks are unusable", async () => {
    mockHybridRetrieve.mockResolvedValue([
      {
        id: "chunk-1",
        sourceType: "policy_document",
        sourceId: "policy-1",
        title: "   ",
        content: "   ",
        chunkIndex: 0,
        subject: null,
        grade: null,
        schoolId: null,
        scope: "GLOBAL",
        sourceLabel: "docs/governance/DATA_GOVERNANCE.md",
        similarity: 0.41,
        rankingScore: 0.41,
      },
    ]);

    const result = await answerGroundedQuestion({
      question: "What is the attendance retention policy?",
      schoolId: "school-1",
      role: "ADMIN",
    });

    expect(mockHybridRetrieve).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "policy" })
    );
    expect(result.retrievalWeak).toBe(true);
    expect(result.hadFallback).toBe(true);
    expect(result.isWeakGrounding).toBe(true);
    expect(result.answer).toContain("could not find enough approved LiberiaLearn content");
    expect(result.sources[0]?.sourceType).toBe("policy");
    expect(result.actions.map((action) => action.type)).toEqual(["SUGGEST_INTERVENTION"]);
    expect(mockRoutedCompletion).not.toHaveBeenCalled();
  });

  it("refuses unscoped student answers even when broad chunks exist", async () => {
    mockHybridRetrieve.mockResolvedValue([
      {
        id: "chunk-1",
        sourceType: "curriculum_content",
        sourceId: "curr-1",
        title: "Fractions Lesson",
        content: "Fractions are equal parts of a whole.",
        chunkIndex: 0,
        subject: "MATH",
        grade: 5,
        schoolId: "school-1",
        scope: "SCHOOL",
        sourceLabel: "teacher-fractions",
        similarity: 0.41,
        rankingScore: 0.41,
      },
    ]);
    mockRoutedCompletion.mockResolvedValue({
      content: JSON.stringify({
        answer: "Fractions are equal parts of a whole.",
        sourceIds: ["chunk-1"],
      }),
      estimatedCostUSD: 0.001,
      inputTokens: 10,
      outputTokens: 10,
      model: "gpt-4o-mini",
      tier: "smart",
    });

    const result = await answerGroundedQuestion({
      question: "What is a fraction?",
      schoolId: "school-1",
      subject: "MATH",
      grade: 5,
      role: "STUDENT",
    });

    expect(result.hadFallback).toBe(true);
    expect(result.isWeakGrounding).toBe(true);
    expect(result.sources).toEqual([]);
    expect(mockHybridRetrieve).not.toHaveBeenCalled();
    expect(mockRoutedCompletion).not.toHaveBeenCalled();
  });

  it("falls back when chunks are empty", async () => {
    mockHybridRetrieve.mockResolvedValue([]);

    const result = await answerGroundedQuestion({
      question: "What is a fraction?",
      schoolId: "school-1",
      role: "STUDENT",
    });

    expect(result.hadFallback).toBe(true);
    expect(result.sources).toEqual([]);
    expect(mockRoutedCompletion).not.toHaveBeenCalled();
  });

  it("preserves staff classroom mode for subject/grade questions and returns grounded curriculum sources", async () => {
    mockHybridRetrieve.mockResolvedValue([
      {
        id: "chunk-1",
        sourceType: "curriculum_content",
        sourceId: "curr-1",
        title: "Fractions Lesson",
        content: "Fractions are equal parts of a whole.",
        chunkIndex: 0,
        subject: "MATH",
        grade: 5,
        schoolId: "school-1",
        scope: "SCHOOL",
        sourceLabel: "teacher-fractions",
        similarity: 0.91,
        rankingScore: 0.91,
      },
    ]);
    mockRoutedCompletion.mockResolvedValue({
      content: JSON.stringify({
        answer: "Fractions describe equal parts of a whole.",
        sourceIds: ["chunk-1"],
      }),
      estimatedCostUSD: 0.001,
      inputTokens: 10,
      outputTokens: 10,
      model: "gpt-4o-mini",
      tier: "smart",
    });

    const result = await answerGroundedQuestion({
      question: "What is a fraction?",
      schoolId: "school-1",
      subject: "MATH",
      grade: 5,
      role: "TEACHER",
    });

    expect(mockHybridRetrieve).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "classroom" })
    );
    expect(result.retrievalWeak).toBe(false);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].id).toBe("chunk-1");
    expect(result.sources[0].sourceType).toBe("curriculum");
    expect(result.actions.map((action) => action.type)).toEqual([
      "GENERATE_ASSIGNMENT",
      "FIX_LESSON",
    ]);
    expect(result.actions[0].payload).toMatchObject({
      subject: "MATH",
      gradeLevel: "5",
    });
  });

  it("allows explicit mixed mode without accidental policy preference", async () => {
    mockHybridRetrieve.mockResolvedValue([
      {
        id: "chunk-2",
        sourceType: "policy_document",
        sourceId: "policy-1",
        title: "Security Model",
        content: "Security guidance.",
        chunkIndex: 0,
        subject: null,
        grade: null,
        schoolId: null,
        scope: "GLOBAL",
        sourceLabel: "docs/governance/SECURITY_MODEL.md",
        similarity: 0.88,
        rankingScore: 0.88,
      },
    ]);
    mockRoutedCompletion.mockResolvedValue({
      content: JSON.stringify({
        answer: "Security guidance applies here.",
        sourceIds: ["chunk-2"],
      }),
      estimatedCostUSD: 0.001,
      inputTokens: 10,
      outputTokens: 10,
      model: "gpt-4o-mini",
      tier: "smart",
    });

    const result = await answerGroundedQuestion({
      question: "Compare lesson guidance and governance constraints.",
      schoolId: "school-1",
      mode: "mixed",
      role: "ADMIN",
    });

    expect(mockHybridRetrieve).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "mixed" })
    );
    expect(result.retrievalWeak).toBe(false);
    expect(result.sources[0].sourceType).toBe("policy");
    expect(result.actions.map((action) => action.type)).toEqual(["SUGGEST_INTERVENTION"]);
  });

  it("normalizes source types to curriculum, lesson, standard, or policy", () => {
    expect(
      normalizeGroundedSourceType({
        sourceType: "lesson_content",
        sourceLabel: "teacher-fractions",
        title: "Fractions Unit",
        content: "Equal parts of a whole",
      })
    ).toBe("curriculum");

    expect(
      normalizeGroundedSourceType({
        sourceType: "assignment",
        sourceLabel: "homework/week-2",
        title: "Practice work",
        content: "Complete these lesson questions",
      })
    ).toBe("lesson");

    expect(
      normalizeGroundedSourceType({
        sourceType: "moe_standard",
        sourceLabel: "standards/math",
        title: "Grade 7 Benchmarks",
        content: "Competency strand outcomes",
      })
    ).toBe("standard");

    expect(
      normalizeGroundedSourceType({
        sourceType: "unknown",
        sourceLabel: "docs/governance/security",
        title: "Security Model",
        content: "Compliance and audit guidance",
      })
    ).toBe("policy");
  });

  it("returns zero spend and cacheHit=true when serving a cached answer", async () => {
    mockGetCachedValue.mockReturnValue({
      answer: "Cached grounded answer",
      sources: [],
      retrievalWeak: false,
      hadFallback: false,
      cacheHit: false,
      isWeakGrounding: false,
      actions: [],
      confidence: "high",
      groundingScore: 0.91,
      sourcesUsed: 1,
      citations: [],
      tokensUsed: 42,
      estimatedCost: 0.002,
    });

    const result = await answerGroundedQuestion({
      question: "What is a fraction?",
      schoolId: "school-1",
      subject: "MATH",
      grade: 5,
      role: "TEACHER",
    });

    expect(result.answer).toBe("Cached grounded answer");
    expect(result.cacheHit).toBe(true);
    expect(result.tokensUsed).toBe(0);
    expect(result.estimatedCost).toBe(0);
    expect(mockRoutedCompletion).not.toHaveBeenCalled();
  });

  describe.each(["TEACHER", "ADMIN"] as const)("a failed safety check, for %s", (role) => {
    const failed = { verdict: "UNCERTAIN" as const, reason: "moderation_error", notChecked: true };
    const ask = () => answerGroundedQuestion({ question: "How do I teach fractions?", schoolId: "school-1", role, chunks: [{ id: "c1", title: "Fractions", sourceType: "lesson", content: "A fraction is an equal part of a whole.", similarity: 0.9 }] as never });
    beforeEach(() => { mockRoutedCompletion.mockResolvedValue({ content: JSON.stringify({ answer: "UNCHECKED TEXT", sourceIds: ["c1"] }), model: "m", tier: "smart", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0 }); });
    it("holds the answer back, says why, and pays for no second try", async () => {
      mockModerateText.mockResolvedValueOnce({ verdict: "SAFE" }).mockResolvedValue(failed);
      const result = await ask();
      expect(result).toMatchObject({ fallbackReason: "safety_check_failed", hadFallback: true, answer: expect.stringMatching(/could not run its safety check.*try again/) });
      expect(JSON.stringify(result)).not.toContain("UNCHECKED TEXT");
      expect(mockRoutedCompletion).toHaveBeenCalledTimes(1);
    });
    it("asks no model when the question could not be checked", async () => {
      mockModerateText.mockResolvedValue(failed);
      expect(await ask()).toMatchObject({ fallbackReason: "safety_check_failed" });
      expect(mockRoutedCompletion).not.toHaveBeenCalled();
    });
    it("does not release text that the check is unsure about", async () => {
      mockModerateText.mockResolvedValueOnce({ verdict: "SAFE" }).mockResolvedValue({ verdict: "UNCERTAIN", reason: "borderline" });
      const result = await ask();
      expect(result.fallbackReason).toBe("output_moderation_unsafe");
      expect(JSON.stringify(result)).not.toContain("UNCHECKED TEXT");
    });
  });
  it("checks a guardian's question by the family rules", async () => {
    mockModerateText.mockResolvedValue({ verdict: "UNSAFE", reason: "guardian_fail_closed:borderline" });
    expect(await answerGroundedQuestion({ question: "Help", schoolId: "school-1", role: "GUARDIAN" })).toMatchObject({ fallbackReason: "input_moderation_blocked" });
    expect(mockModerateText).toHaveBeenCalledWith("Help", "input", expect.objectContaining({ audience: "guardian" }));
  });

  it("blocks unsafe input before any retrieval or LLM call (NR-9.5)", async () => {
    mockModerateText.mockResolvedValueOnce({ verdict: "UNSAFE", reason: "unsafe_input" });

    const result = await answerGroundedQuestion({
      question: "something unsafe",
      schoolId: "school-1",
      role: "STUDENT",
    });

    expect(result.fallbackReason).toBe("input_moderation_blocked");
    expect(result.answer).toContain("can't help with that");
    expect(mockHybridRetrieve).not.toHaveBeenCalled();
    expect(mockRoutedCompletion).not.toHaveBeenCalled();
  });

  it("regenerates once on unsafe output, then escalates and blocks if still unsafe (NR-9.5)", async () => {
    mockHybridRetrieve.mockResolvedValue([
      {
        id: "chunk-1",
        sourceType: "curriculum_content",
        sourceId: "curr-1",
        title: "Fractions Lesson",
        content: "Fractions are equal parts of a whole.",
        chunkIndex: 0,
        subject: "MATH",
        grade: 5,
        schoolId: "school-1",
        scope: "SCHOOL",
        sourceLabel: "teacher-fractions",
        similarity: 0.91,
        rankingScore: 0.91,
      },
    ]);
    mockRoutedCompletion.mockResolvedValue({
      content: JSON.stringify({ answer: "an unsafe answer", sourceIds: ["chunk-1"] }),
      estimatedCostUSD: 0.001,
      inputTokens: 10,
      outputTokens: 10,
      model: "gpt-4o-mini",
      tier: "smart",
    });
    // input SAFE, then output UNSAFE twice (initial + retry)
    mockModerateText
      .mockResolvedValueOnce({ verdict: "SAFE" })
      .mockResolvedValueOnce({ verdict: "UNSAFE", reason: "unsafe_output" })
      .mockResolvedValueOnce({ verdict: "UNSAFE", reason: "unsafe_output" });

    const result = await answerGroundedQuestion({
      question: "What is a fraction?",
      schoolId: "school-1",
      subject: "MATH",
      grade: 5,
      role: "TEACHER",
    });

    expect(mockRoutedCompletion).toHaveBeenCalledTimes(2);
    expect(result.fallbackReason).toBe("output_moderation_unsafe");
    expect(result.answer).toContain("can't help with that");
    expect(mockEnqueueEscalation).toHaveBeenCalledWith(
      expect.objectContaining({ priority: "HIGH", schoolId: "school-1" })
    );
  });

  it("uses the regenerated answer when the retry passes moderation (NR-9.5)", async () => {
    mockHybridRetrieve.mockResolvedValue([
      {
        id: "chunk-1",
        sourceType: "curriculum_content",
        sourceId: "curr-1",
        title: "Fractions Lesson",
        content: "Fractions are equal parts of a whole.",
        chunkIndex: 0,
        subject: "MATH",
        grade: 5,
        schoolId: "school-1",
        scope: "SCHOOL",
        sourceLabel: "teacher-fractions",
        similarity: 0.91,
        rankingScore: 0.91,
      },
    ]);
    mockRoutedCompletion
      .mockResolvedValueOnce({
        content: JSON.stringify({ answer: "an unsafe answer", sourceIds: ["chunk-1"] }),
        estimatedCostUSD: 0.001,
        inputTokens: 10,
        outputTokens: 10,
        model: "gpt-4o-mini",
        tier: "smart",
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({ answer: "a safe regenerated answer", sourceIds: ["chunk-1"] }),
        estimatedCostUSD: 0.001,
        inputTokens: 10,
        outputTokens: 10,
        model: "gpt-4o-mini",
        tier: "smart",
      });
    mockModerateText
      .mockResolvedValueOnce({ verdict: "SAFE" })
      .mockResolvedValueOnce({ verdict: "UNSAFE", reason: "unsafe_output" })
      .mockResolvedValueOnce({ verdict: "SAFE" });

    const result = await answerGroundedQuestion({
      question: "What is a fraction?",
      schoolId: "school-1",
      subject: "MATH",
      grade: 5,
      role: "TEACHER",
    });

    expect(result.answer).toBe("a safe regenerated answer");
    expect(mockEnqueueEscalation).not.toHaveBeenCalled();
  });
});
