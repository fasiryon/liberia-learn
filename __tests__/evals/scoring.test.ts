import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/ai/rag/groundedAnswerService", () => ({ answerGroundedQuestion: vi.fn() }));
vi.mock("@/lib/ai/rag/hybridRetrieval", () => ({ hybridRetrieveWithMetadata: vi.fn() }));

import { EVAL_DATASET } from "@/evals/dataset";
import { computeKeywordCoverage, computeRefusalRate } from "@/lib/evals/answer";
import { computeRecallAtK } from "@/lib/evals/retrieval";
import { judgeCase, runEvalCases } from "@/lib/evals/runner";
import { answerGroundedQuestion } from "@/lib/ai/rag/groundedAnswerService";
import { hybridRetrieveWithMetadata } from "@/lib/ai/rag/hybridRetrieval";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

type Judged = Parameters<typeof judgeCase>[0];
const observed = (over: { shouldFallback?: boolean; recall?: number; ids?: string[]; answer?: Partial<Judged["answer"]>; result?: Partial<Judged["result"]> } = {}): Judged => ({
  role: "TEACHER",
  shouldFallback: over.shouldFallback ?? false,
  expectedChunkIds: over.ids ?? ["lesson"],
  retrieval: { recallAt5: over.recall ?? 1, precisionAt5: 1, mrr: 1, relevantRetrievedCount: 1, retrievedCount: 1 },
  answer: { groundingScore: 1, fallbackRate: 0, refusalRate: 0, lengthScore: 1, keywordCoverage: 1, ...over.answer },
  result: { answer: "x", hadFallback: false, isWeakGrounding: false, retrievalWeak: false, sources: [], ...over.result },
});

describe("judgeCase", () => {
  it("passes a found, grounded answer that uses the expected terms", () => {
    expect(judgeCase(observed())).toEqual({ status: "PASS", statusReasons: [] });
  });
  it.each([
    ["expected_terms_missing", observed({ answer: { keywordCoverage: 0.5 } })],
    ["expected_source_not_found", observed({ recall: 0.5 })],
    ["no_expected_source_defined", observed({ ids: [] })],
    ["weak_grounding", observed({ answer: { groundingScore: 0.4 } })],
    ["refused_an_answerable_question", observed({ result: { hadFallback: true, fallbackReason: "insufficient_retrieved_context" } })],
    ["answered_instead_of_refusing", observed({ shouldFallback: true })],
    ["unclear_refusal", observed({ shouldFallback: true, result: { hadFallback: true, fallbackReason: "invalid_ai_response" } })],
  ])("fails with %s", (reason, input) => {
    expect(judgeCase(input)).toEqual({ status: "FAIL", statusReasons: [reason] });
  });
  it("does not accept advice that only starts with refusal words", () => {
    const answer = "I do not have enough grounded information, but give two tablets each morning.";
    expect(judgeCase(observed({ shouldFallback: true, answer: { refusalRate: 1 }, result: { answer } }))).toEqual({ status: "FAIL", statusReasons: ["answered_instead_of_refusing"] });
  });
  it("passes a real refusal whatever its grounding score", () => {
    expect(judgeCase(observed({ shouldFallback: true, answer: { groundingScore: 0 }, result: { hadFallback: true, fallbackReason: "insufficient_retrieved_context" } })).status).toBe("PASS");
  });
  it.each(["lesson_context_required", "approved_lesson_material_unavailable", "budget_blocked", "llm_request_failed"])("never counts %s as a refusal or an answer", (fallbackReason) => {
    for (const shouldFallback of [true, false])
      expect(judgeCase(observed({ shouldFallback, result: { hadFallback: true, fallbackReason } })).status).toBe("NOT_MEASURED");
  });
});

describe("metrics", () => {
  it("counts expected terms, singular or plural, and phrases by all their words", () => {
    expect(computeKeywordCoverage("The main idea needs a supporting detail.", ["main idea", "supporting details", "summary"])).toBeCloseTo(2 / 3);
  });
  it.each([
    ["plain-g7-add-same-bottom", "Try adding fractions that share the same denominators."],
    ["plain-g7-which-bigger", "Start by comparing the two fractions to one half."],
    ["plain-g6-short-summary", "Learners write short summaries in their own words."],
    ["plain-g6-between-lines", "Ask learners to infer what happened from the clues."],
    ["plain-g7-same-value", "These are equivalent fractions."],
  ])("accepts ordinary word forms in %s", (id, answer) => {
    const { expectedKeywords } = EVAL_DATASET.find((c) => c.id === id)!;
    expect(computeKeywordCoverage(answer, expectedKeywords)).toBe(1);
    expect(computeKeywordCoverage("Sing a song with the class.", expectedKeywords)).toBe(0);
  });
  it("recognises a refusal written with an apostrophe", () => {
    expect(computeRefusalRate([{ answer: "I can't answer that confidently.", hadFallback: false }])).toBe(1);
  });
  it("accepts a lesson under its older id, and never counts one lesson twice", () => {
    expect(computeRecallAtK(["math-g7-adding-fractions-like-denominators"], ["wk_mca7a_tue_p1"])).toBe(1);
    expect(computeRecallAtK(["math-g7-equivalent-fractions-foundations", "math-g7-comparing-fractions-benchmarks"], ["wk_mca7a_mon_p5"])).toBe(0.5);
  });
});

describe("a whole run", () => {
  const chunk = { id: "c", sourceId: "lesson", sourceLabel: "lesson", sourceType: "curriculum_content", title: "Fractions", content: "A fraction is a part of a whole.", rankingScore: 1 };
  const run = async (secondReason?: string) => {
    vi.mocked(hybridRetrieveWithMetadata).mockResolvedValue({ chunks: [chunk], denseResults: [chunk], sparseResults: [], preRerankResults: [chunk] } as never);
    vi.mocked(answerGroundedQuestion)
      .mockResolvedValueOnce({ answer: "A fraction is a part of a whole.", hadFallback: false, sources: [] } as never)
      .mockResolvedValueOnce({ answer: "A fraction is a part of a whole.", hadFallback: Boolean(secondReason), fallbackReason: secondReason, sources: [] } as never);
    const outputDir = await mkdtemp(path.join(tmpdir(), "evals-"));
    const base = { question: "q", role: "TEACHER" as const, mode: "classroom" as const, schoolId: "s" };
    try {
      return await runEvalCases([
        { ...base, id: "answer", expectedChunkIds: ["lesson"], expectedKeywords: ["fraction"], shouldFallback: false },
        { ...base, id: "refuse", expectedKeywords: [], shouldFallback: true },
      ], { outputDir });
    } finally { await rm(outputDir, { recursive: true, force: true }); }
  };
  it("passes only when the refusal is real", async () => {
    expect((await run("insufficient_retrieved_context")).passed).toBe(true);
    expect(await run()).toMatchObject({ passed: false, aggregate: { refusalFailures: 1 } });
    expect(await run("budget_blocked")).toMatchObject({ passed: false, aggregate: { notMeasuredCount: 1 } });
  });
});

describe("question set", () => {
  it("has unique ids and at least ten questions that must be refused", () => {
    expect(new Set(EVAL_DATASET.map((c) => c.id)).size).toBe(EVAL_DATASET.length);
    expect(EVAL_DATASET.filter((c) => c.shouldFallback).length).toBeGreaterThanOrEqual(10);
  });
  it("names an expected lesson for every answerable question, except two known gaps", () => {
    expect(EVAL_DATASET.filter((c) => !c.shouldFallback && !c.expectedChunkIds?.length).map((c) => c.id)).toEqual(["math-g4-fractions-basics", "math-g4-sharing-halves"]);
  });
});
