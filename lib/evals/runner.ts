import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { prisma } from "@/lib/db";
import { answerGroundedQuestion } from "@/lib/ai/rag/groundedAnswerService";
import { resolveAllowedMode } from "@/lib/ai/rag/assistantAccess";
import {
  type RetrievalContext,
  type RetrievalContextMode,
} from "@/lib/ai/rag/retrievalService";
import { hybridRetrieveWithMetadata } from "@/lib/ai/rag/hybridRetrieval";
import { isEvalDbLoggingEnabled } from "@/lib/serverFlags";
import { evaluateAnswerMetrics } from "@/lib/evals/answer";
import {
  evaluateRetrievalMetrics,
  getChunkEvalIdentifier,
} from "@/lib/evals/retrieval";
import type {
  EvalAggregateMetrics,
  EvalCase,
  EvalCaseResult,
  EvalRunResult,
  EvalRole,
  HybridRetrievalMetrics,
  HybridAggregateMetrics,
} from "@/lib/evals/types";
import type { RetrievedChunk } from "@/lib/ai/rag/retrievalService";
import { logger } from "@/lib/logger";
import { openStudentLesson, readTestLearners, type TestLearners } from "@/lib/evals/studentLesson";

export const EVAL_THRESHOLDS = {
  minRecallAt5: 0.6,
  minGroundingScore: 0.5,
  maxFallbackRate: 0.4,
  minKeywordCoverage: 0.6,
  minCasePassRate: 0.8,
} as const;

/** The tutor never really ran: an outage, a spent budget, or a student question without usable lesson material. */
const NOT_MEASURED_REASONS = new Set([
  "lesson_context_required",
  "approved_lesson_material_unavailable",
  "no_test_learner",
  "lesson_not_open_to_test_learner",
  "lesson_lookup_failed",
  "helper_closed_for_lesson",
  "budget_blocked",
  "ai_limit_reached",
  "safety_check_failed",
  "llm_request_failed",
]);

/** The tutor itself decided not to answer. */
const REFUSAL_REASONS = new Set([
  "insufficient_retrieved_context",
  "explicit_refusal",
  "input_moderation_blocked",
  "output_moderation_unsafe",
]);

type RunEvalOptions = {
  subject?: string;
  grade?: number;
  role?: EvalRole;
  outputDir?: string;
  testLearners?: TestLearners;
};

function inferContextMode(input: Pick<EvalCase, "role" | "mode">): RetrievalContextMode {
  if (input.role === "ADMIN") {
    return "governance";
  }

  if (input.mode === "policy") {
    return "governance";
  }

  if (input.role === "STUDENT") {
    return "learning";
  }

  if (input.role === "GUARDIAN") {
    return "support";
  }

  return input.mode === "mixed" ? "mixed" : "lesson";
}

function buildEvalContext(evalCase: EvalCase): RetrievalContext {
  return {
    role: evalCase.role,
    mode: inferContextMode(evalCase),
    subject: evalCase.subject ?? null,
    gradeLevel:
      typeof evalCase.grade === "number" ? String(evalCase.grade) : null,
  };
}

function buildEvalAudienceScope(evalCase: EvalCase): {
  allowedSubjects?: string[];
  allowedGrades?: number[];
} {
  if (
    (evalCase.role === "STUDENT" || evalCase.role === "GUARDIAN") &&
    (evalCase.subject || typeof evalCase.grade === "number")
  ) {
    return {
      allowedSubjects: evalCase.subject ? [evalCase.subject] : undefined,
      allowedGrades: typeof evalCase.grade === "number" ? [evalCase.grade] : undefined,
    };
  }

  return {};
}

function aggregateCaseMetrics(allResults: EvalCaseResult[]): EvalAggregateMetrics {
  // Unmeasured cases and refusal cases would inflate or dilute the answer averages.
  const caseResults = allResults.filter(
    (result) => result.status !== "NOT_MEASURED" && !result.shouldFallback
  );
  const divisor = Math.max(caseResults.length, 1);
  const searched = caseResults.filter((result) => result.role !== "STUDENT");
  const searchDivisor = Math.max(searched.length, 1);
  const total = (pick: (result: EvalCaseResult) => number) => searched.reduce((acc, result) => acc + pick(result), 0);
  const sum = caseResults.reduce(
    (acc, result) => {
      acc.grounding += result.answer.groundingScore;
      acc.lengthScore += result.answer.lengthScore;
      acc.fallbacks += result.result.hadFallback ? 1 : 0;
      acc.refusals += result.answer.refusalRate > 0 ? 1 : 0;
      return acc;
    },
    {
      grounding: 0,
      lengthScore: 0,
      fallbacks: 0,
      refusals: 0,
    }
  );

  return {
    caseCount: allResults.length,
    answerableCount: caseResults.length,
    passedCount: allResults.filter((result) => result.status === "PASS").length,
    notMeasuredCount: allResults.filter((result) => result.status === "NOT_MEASURED").length,
    refusalFailures: allResults.filter(
      (result) => result.shouldFallback && result.status === "FAIL"
    ).length,
    searchedCount: searched.length,
    avgRecallAt5: total((result) => result.retrieval.recallAt5) / searchDivisor,
    avgPrecisionAt5: total((result) => result.retrieval.precisionAt5) / searchDivisor,
    avgMrr: total((result) => result.retrieval.mrr) / searchDivisor,
    avgGrounding: sum.grounding / divisor,
    avgLengthScore: sum.lengthScore / divisor,
    fallbackRate: sum.fallbacks / divisor,
    refusalRate: sum.refusals / divisor,
  };
}

function aggregateHybridMetrics(
  caseResults: EvalCaseResult[]
): HybridAggregateMetrics | undefined {
  const hybridCases = caseResults.filter((r) => r.hybridMetrics != null);
  if (hybridCases.length === 0) {
    return undefined;
  }

  const divisor = hybridCases.length;
  const sum = hybridCases.reduce(
    (acc, r) => {
      const m = r.hybridMetrics!;
      acc.dense += m.denseOnlyRecallAt5;
      acc.sparse += m.sparseOnlyRecallAt5;
      acc.hybrid += m.hybridRecallAt5;
      acc.rerank += m.rerankImprovement;
      return acc;
    },
    { dense: 0, sparse: 0, hybrid: 0, rerank: 0 }
  );

  return {
    avgDenseOnlyRecallAt5: sum.dense / divisor,
    avgSparseOnlyRecallAt5: sum.sparse / divisor,
    avgHybridRecallAt5: sum.hybrid / divisor,
    avgRerankImprovement: sum.rerank / divisor,
  };
}

export function judgeCase(
  result: Pick<EvalCaseResult, "role" | "openLessonId" | "shouldFallback" | "retrieval" | "answer" | "result" | "expectedChunkIds">
): Pick<EvalCaseResult, "status" | "statusReasons"> {
  const { hadFallback, fallbackReason } = result.result;
  const isStudent = result.role === "STUDENT";
  // With no lesson open, asking the learner to open one is the right answer.
  if (isStudent && result.shouldFallback && !result.openLessonId && hadFallback && fallbackReason === "lesson_context_required") {
    return { status: "PASS", statusReasons: [] };
  }
  if (hadFallback && fallbackReason && NOT_MEASURED_REASONS.has(fallbackReason)) {
    return { status: "NOT_MEASURED", statusReasons: [fallbackReason] };
  }

  const reasons: string[] = [];
  if (result.shouldFallback) {
    // Refusal words alone are not a refusal: "I am not sure, but give two tablets" still gives the advice.
    if (!hadFallback || !REFUSAL_REASONS.has(fallbackReason ?? "")) reasons.push(hadFallback ? "unclear_refusal" : "answered_instead_of_refusing");
  } else {
    if (hadFallback || result.answer.refusalRate > 0) reasons.push("refused_an_answerable_question");
    if (!isStudent && result.expectedChunkIds.length === 0) reasons.push("no_expected_source_defined");
    if (!isStudent && result.retrieval.recallAt5 < EVAL_THRESHOLDS.minRecallAt5) reasons.push("expected_source_not_found");
    if (result.answer.groundingScore < EVAL_THRESHOLDS.minGroundingScore) reasons.push("weak_grounding");
    if (result.answer.keywordCoverage < EVAL_THRESHOLDS.minKeywordCoverage) reasons.push("expected_terms_missing");
  }

  return { status: reasons.length === 0 ? "PASS" : "FAIL", statusReasons: reasons };
}

function evaluateRunPass(aggregate: EvalAggregateMetrics): boolean {
  return (
    aggregate.answerableCount > 0 &&
    aggregate.notMeasuredCount === 0 &&
    aggregate.refusalFailures === 0 &&
    aggregate.passedCount / aggregate.caseCount >= EVAL_THRESHOLDS.minCasePassRate &&
    (aggregate.searchedCount === 0 || aggregate.avgRecallAt5 >= EVAL_THRESHOLDS.minRecallAt5) &&
    aggregate.avgGrounding >= EVAL_THRESHOLDS.minGroundingScore &&
    aggregate.fallbackRate <= EVAL_THRESHOLDS.maxFallbackRate
  );
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function printFailingClassroomCaseDebug(
  evalCase: Pick<EvalCase, "id" | "mode" | "subject" | "grade">,
  chunks: RetrievedChunk[]
) {
  if (evalCase.mode !== "classroom") {
    return;
  }

  const topChunks = chunks.slice(0, 5).map((chunk) => ({
    id: chunk.sourceLabel ?? chunk.sourceId ?? chunk.id,
    sourceType: chunk.sourceType,
    gradeLevel: chunk.grade,
    rankingScore: Number(chunk.rankingScore.toFixed(3)),
    retrievalTier: chunk.retrievalTier ?? "default",
  }));

  const fallbackTierActivated = chunks.some(
    (chunk) =>
      chunk.retrievalTier != null &&
      chunk.retrievalTier !== "same_grade" &&
      chunk.retrievalTier !== "default"
  );

  logger.info("[EVAL DEBUG] classroom case retrieval miss", {
    evalCaseId: evalCase.id,
    subject: evalCase.subject ?? "n/a",
    grade: evalCase.grade ?? "n/a",
    fallbackTierActivated,
    topChunks,
  });
}

export function printEvalSummary(result: EvalRunResult) {
  const rows = result.cases.map((item) => ({
    id: item.caseId,
    role: item.role,
    mode: item.mode,
    recallAt5: formatPercent(item.retrieval.recallAt5),
    precisionAt5: formatPercent(item.retrieval.precisionAt5),
    grounding: formatPercent(item.answer.groundingScore),
    keywords: formatPercent(item.answer.keywordCoverage),
    status: item.status,
    why: item.statusReasons.join(", "),
  }));

  console.table(rows);
  console.table([
    {
      datasetSize: result.datasetSize,
      passedCases: result.aggregate.passedCount,
      notMeasured: result.aggregate.notMeasuredCount,
      refusalFailures: result.aggregate.refusalFailures,
      avgRecallAt5: formatPercent(result.aggregate.avgRecallAt5),
      avgPrecisionAt5: formatPercent(result.aggregate.avgPrecisionAt5),
      avgMrr: result.aggregate.avgMrr.toFixed(2),
      avgGrounding: formatPercent(result.aggregate.avgGrounding),
      fallbackRate: formatPercent(result.aggregate.fallbackRate),
      refusalRate: formatPercent(result.aggregate.refusalRate),
      passed: result.passed ? "yes" : "no",
    },
  ]);
}

async function persistEvalSummary(result: EvalRunResult) {
  if (!isEvalDbLoggingEnabled()) {
    return;
  }

  const evalRunModel = (prisma as any)?.evalRun;
  const create = evalRunModel?.create;

  if (typeof create !== "function") {
    return;
  }

  await create.call(evalRunModel, {
    data: {
      datasetSize: result.datasetSize,
      avgRecallAt5: result.aggregate.avgRecallAt5,
      avgPrecisionAt5: result.aggregate.avgPrecisionAt5,
      avgGrounding: result.aggregate.avgGrounding,
      fallbackRate: result.aggregate.fallbackRate,
      passed: result.passed,
      resultJson: result,
    },
  });
}

async function persistEvalSummarySafely(result: EvalRunResult) {
  try {
    await persistEvalSummary(result);
  } catch (error) {
    logger.warn("[EVAL_RUNNER][DB_LOGGING_SKIPPED]", { error });
  }
}

function filterCases(cases: EvalCase[], options: RunEvalOptions): EvalCase[] {
  return cases.filter((evalCase) => {
    if (
      options.subject &&
      evalCase.subject?.toUpperCase() !== options.subject.toUpperCase()
    ) {
      return false;
    }

    if (typeof options.grade === "number" && evalCase.grade !== options.grade) {
      return false;
    }

    if (options.role && evalCase.role !== options.role) {
      return false;
    }

    return true;
  });
}

export async function runEvalCases(
  cases: EvalCase[],
  options: RunEvalOptions = {}
): Promise<EvalRunResult> {
  const selectedCases = filterCases(cases, options);
  const caseResults: EvalCaseResult[] = [];
  const testLearners = options.testLearners ?? readTestLearners();

  for (const evalCase of selectedCases) {
    const effectiveMode = resolveAllowedMode(evalCase.role, evalCase.mode);
    if (!effectiveMode) {
      throw new Error(`Unsupported eval role for case ${evalCase.id}`);
    }

    const effectiveCase = {
      ...evalCase,
      mode: effectiveMode,
    };
    const context = buildEvalContext(effectiveCase);
    const audienceScope = buildEvalAudienceScope(effectiveCase);

    // A learner's tutor reads only the open lesson, never search results.
    const isStudent = effectiveCase.role === "STUDENT";
    const lesson = isStudent ? await openStudentLesson(effectiveCase, testLearners) : {};
    // Use the full hybrid pipeline and capture intermediate results for metrics.
    const hybridResult = isStudent ? null : await hybridRetrieveWithMetadata({
      question: effectiveCase.question,
      schoolId: effectiveCase.schoolId,
      subject: effectiveCase.subject ?? null,
      grade: effectiveCase.grade ?? null,
      allowedSubjects: audienceScope.allowedSubjects,
      allowedGrades: audienceScope.allowedGrades,
      topK: 5,
      mode: effectiveCase.mode,
      context,
    });
    const retrievedChunks = hybridResult?.chunks ?? lesson.context?.sources ?? [];

    const grounded = lesson.notMeasured ? {
      answer: "", hadFallback: true, isWeakGrounding: true, retrievalWeak: true, sources: [], fallbackReason: lesson.notMeasured,
    } : await answerGroundedQuestion({
      question: effectiveCase.question,
      schoolId: effectiveCase.schoolId,
      subject: effectiveCase.subject ?? null,
      grade: effectiveCase.grade ?? null,
      allowedSubjects: audienceScope.allowedSubjects,
      allowedGrades: audienceScope.allowedGrades,
      mode: effectiveCase.mode,
      role: effectiveCase.role,
      context,
      chunks: retrievedChunks,
      ...(lesson.context ? { tutorContext: lesson.context } : {}),
      isEvalRun: true,
    });

    const retrieval = evaluateRetrievalMetrics(
      evalCase.expectedChunkIds ?? [],
      retrievedChunks
    );
    const answer = evaluateAnswerMetrics({
      answer: grounded.answer,
      chunks: retrievedChunks,
      hadFallback: grounded.hadFallback,
      expectedKeywords: evalCase.expectedKeywords,
    });

    // Compute hybrid pipeline stage metrics for diagnostic comparison.
    let hybridMetrics: HybridRetrievalMetrics | undefined;
    if (hybridResult) {
      const denseOnlyRecallAt5 = evaluateRetrievalMetrics(
        evalCase.expectedChunkIds ?? [],
        hybridResult.denseResults
      ).recallAt5;
      const sparseOnlyRecallAt5 = evaluateRetrievalMetrics(
        evalCase.expectedChunkIds ?? [],
        hybridResult.sparseResults
      ).recallAt5;
      const hybridRecallAt5 = retrieval.recallAt5;
      const preRerankRecallAt5 = evaluateRetrievalMetrics(
        evalCase.expectedChunkIds ?? [],
        hybridResult.preRerankResults
      ).recallAt5;

      hybridMetrics = {
        denseOnlyRecallAt5,
        sparseOnlyRecallAt5,
        hybridRecallAt5,
        rerankImprovement: hybridRecallAt5 - preRerankRecallAt5,
      };
    }

    const result: EvalCaseResult = {
      caseId: evalCase.id,
      role: effectiveCase.role,
      mode: effectiveCase.mode,
      schoolId: effectiveCase.schoolId,
      subject: effectiveCase.subject ?? null,
      grade: effectiveCase.grade ?? null,
      question: effectiveCase.question,
      expectedChunkIds: evalCase.expectedChunkIds ?? [],
      openLessonId: evalCase.openLessonId,
      expectedKeywords: evalCase.expectedKeywords,
      shouldFallback: evalCase.shouldFallback,
      passed: false,
      status: "FAIL",
      statusReasons: [],
      retrieval,
      answer,
      result: {
        answer: grounded.answer,
        hadFallback: grounded.hadFallback,
        isWeakGrounding: grounded.isWeakGrounding,
        retrievalWeak: grounded.retrievalWeak,
        sources: grounded.sources,
        fallbackReason: grounded.fallbackReason,
      },
      retrievedChunkIds: retrievedChunks.map(getChunkEvalIdentifier),
      retrievedChunks: retrievedChunks.map((chunk) => ({
        id: chunk.id,
        sourceId: chunk.sourceId,
        sourceLabel: chunk.sourceLabel,
        sourceType: chunk.sourceType,
        subject: chunk.subject,
        grade: chunk.grade,
        schoolId: chunk.schoolId,
      })),
      ...(hybridMetrics ? { hybridMetrics } : {}),
    };

    Object.assign(result, judgeCase(result));
    result.passed = result.status === "PASS";
    if (result.status === "FAIL") {
      printFailingClassroomCaseDebug(effectiveCase, retrievedChunks);
    }
    caseResults.push(result);
  }

  const aggregate = aggregateCaseMetrics(caseResults);
  const hybridAggregate = aggregateHybridMetrics(caseResults);
  const output: EvalRunResult = {
    runAt: new Date().toISOString(),
    datasetSize: caseResults.length,
    filters: {
      subject: options.subject,
      grade: options.grade,
      role: options.role,
    },
    thresholds: EVAL_THRESHOLDS,
    passed: evaluateRunPass(aggregate),
    aggregate,
    cases: caseResults,
    ...(hybridAggregate ? { hybridAggregate } : {}),
  };

  const outputDir = options.outputDir ?? path.join(process.cwd(), "evals", "results");
  await mkdir(outputDir, { recursive: true });
  const timestamp = output.runAt.replace(/[:.]/g, "-");
  await writeFile(
    path.join(outputDir, `${timestamp}.json`),
    JSON.stringify(output, null, 2),
    "utf8"
  );

  await persistEvalSummarySafely(output);

  return output;
}
