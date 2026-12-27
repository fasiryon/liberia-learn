import { z } from "zod";
import { PINNED_MODELS, type PinnedProvider } from "@/lib/ai/pinnedCompletion";
import { projectItemForLearner, assertLearnerSafe, protectedStrings } from "@/lib/assessment/v2/projection";
import { scoreResponse } from "@/lib/assessment/v2/scoring";
import type { AssessmentItemV2, ProtectedScoringSpec } from "@/lib/assessment/v2/types";
import type { FactoryArtifact } from "./types";
import { BASE_AGENTS } from "@/lib/curriculum/review/aiReviewPrompts";
import { parseAIReviewResult, validateDeterministicAIReview } from "@/lib/curriculum/review/aiEvidenceValidator";
import { buildPrompt, getPrompt } from "@/lib/ai/promptRegistry";
// A6 (T1 12-13): governed archives, byte-identical moves, locked in prompt-manifest.lock.json. The p2b reviewer prompts are
// registered here at module load (previously lazily inside runFactoryReviewPanel), so they can be locked and verified.
import { prompt as solverPrompt } from "@/lib/ai/prompts/archive/factory.v2.answer-key-solver/1.0.0";
import "@/lib/ai/prompts/archive/factory.p2b.ai.subject-sme.v1/1.0.0";
import "@/lib/ai/prompts/archive/factory.p2b.ai.curriculum-sme.v1/1.0.0";
import "@/lib/ai/prompts/archive/factory.p2b.ai.adjudicator.v1/1.0.0";
import { assertPaidCallGated, type ModelComplete } from "./modelExecutors";

export function assertIndependentRouting(authors: readonly PinnedProvider[], reviewers: readonly PinnedProvider[]): void {
  if (!authors.length || !reviewers.length || [...authors, ...reviewers].some(provider => !PINNED_MODELS[provider])) throw new Error("factory_routing_incomplete");
  if (reviewers.some(reviewer => authors.some(author => PINNED_MODELS[author].family === PINNED_MODELS[reviewer].family))) throw new Error("factory_reviewer_family_not_independent");
}

const id = z.string().min(1).max(500);
const response = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("BLANK") }),
  z.strictObject({ kind: z.literal("SINGLE_SELECT"), optionId: z.string() }),
  z.strictObject({ kind: z.literal("MULTI_SELECT"), optionIds: z.array(id) }),
  z.strictObject({ kind: z.literal("NUMERIC"), value: z.string(), unit: z.string().nullable() }),
  z.strictObject({ kind: z.literal("ORDERING"), order: z.array(id) }),
  z.strictObject({ kind: z.literal("MATCHING"), pairs: z.array(z.strictObject({ leftId: id, rightId: id })) }),
  z.strictObject({ kind: z.literal("TEXT"), text: z.string().max(16000) }),
]);
const solverSchema = z.strictObject({ responses: z.array(z.strictObject({ itemId: id, itemVersion: id, response })).max(500) });

/** Only the learner projection crosses the completion boundary. Protected specs stay with scoreResponse. */
export async function blindSolveAssessment(input: { items: readonly AssessmentItemV2[]; specs: readonly ProtectedScoringSpec[];
  solve: (projection: unknown) => Promise<string> }): Promise<{ agreed: number; keyed: number }> {
  const keyed = input.items.flatMap(item => {
    const spec = input.specs.find(spec => spec.itemId === item.itemId && spec.itemVersion === item.version);
    if (!spec) throw new Error("factory_solver_spec_missing");
    return spec.key.kind === "RUBRIC" || (spec.key.kind === "SHORT_CONSTRUCTED" && spec.key.autoScore === "HUMAN_ONLY") ? [] : [{ item, spec }];
  });
  if (!keyed.length) throw new Error("factory_solver_no_keyed_items");
  const projection = { items: keyed.map(({ item, spec }) => projectItemForLearner(item, { attemptId: "factory-blind-solver-v1", points: spec.maxPoints, independent: true })) };
  assertLearnerSafe(projection, protectedStrings(input.items, input.specs));
  const parsed = solverSchema.parse(JSON.parse(await input.solve(structuredClone(projection))));
  const identities = parsed.responses.map(answer => `${answer.itemId}@${answer.itemVersion}`);
  if (parsed.responses.length !== keyed.length || new Set(identities).size !== keyed.length ||
      keyed.some(({ item }) => !identities.includes(`${item.itemId}@${item.version}`))) throw new Error("factory_solver_response_set_mismatch");
  for (const { item, spec } of keyed) {
    const answer = parsed.responses.find(answer => answer.itemId === item.itemId && answer.itemVersion === item.version);
    if (!answer) throw new Error("factory_solver_response_missing");
    // Complete runtime schema parsing precedes the domain boundary (repo strictNullChecks is off).
    const scored = scoreResponse(item, spec, answer.response as Parameters<typeof scoreResponse>[2]);
    if (scored.status !== "SCORED" || scored.points !== scored.maxPoints) throw new Error(`factory_solver_disagreement:${item.itemId}`);
  }
  return { agreed: keyed.length, keyed: keyed.length };
}

/** Deliberately omit teacher documents, scoring specs, feedback, expected observations and formative keys. */
export function blindReviewProjection(artifacts: readonly FactoryArtifact[]) {
  const assessments = artifacts.flatMap(artifact => artifact.payload.kind === "ASSESSMENT" ? [artifact.payload] : []);
  const secrets = assessments.flatMap(assessment => protectedStrings(assessment.items, assessment.specs));
  const payload = {
    lessons: artifacts.flatMap(artifact => artifact.payload.kind === "LESSON" ? [{ id: artifact.id, title: artifact.payload.candidate.title,
      objectiveIds: [...new Set(artifact.payload.candidate.scenes.flatMap(scene => scene.objectiveIds))],
      scenes: artifact.payload.candidate.scenes.map(scene => ({ id: scene.id, title: scene.title, body: scene.content.body,
        learnerAction: scene.learnerAction, objectiveIds: scene.objectiveIds,
        interaction: scene.interaction.kind === "SINGLE_CHOICE" ? { kind: scene.interaction.kind, items: scene.interaction.items.map(item => ({
          id: item.id, prompt: item.prompt, options: item.options.map(option => ({ id: option.id, text: option.text })) })) } : scene.interaction })) }] : []),
    assessments: assessments.map(assessment => ({ items: assessment.items.map(item => projectItemForLearner(item,
      { attemptId: "factory-review-v1", points: assessment.form.items.find(ref => ref.itemId === item.itemId)?.points ?? 0, independent: true })) })),
  };
  assertLearnerSafe(payload, secrets);
  return payload;
}



/** What parseAIReviewResult and validateDeterministicAIReview refuse, said to the reviewer before it answers. It asks for a form, never for a verdict. */
export const REVIEW_REPLY_RULES = [
  "dimensions is one object with all ten named keys. In every one, status, severity and rationale are non-empty text; write severity \"none\" when there is no fault. Never leave a field out or null.",
  "evidenceRefs is a list of ids copied exactly from evidence[].id in this input. Cite the ids you relied on; use [] where you relied on none. Never cite anything else.",
  "confidence is a number from 0 to 100, for example 85, not 0.85. rationale is non-empty text.",
];

/** Reuses the P2B specialist definitions, parser, rubric and deterministic evidence validation. */
export async function runFactoryReviewPanel(input: { artifacts: readonly FactoryArtifact[]; authors: readonly PinnedProvider[];
  evaluate: PinnedProvider; critique: PinnedProvider; complete: ModelComplete }) {
  // Only the pre-checked, budgeted completion from createModelExecutors, and only for artifacts of its own blueprint.
  assertPaidCallGated(input.complete, input.artifacts);
  assertIndependentRouting(input.authors, [input.evaluate, input.critique]);
  const projection = blindReviewProjection(input.artifacts);
  const assessments = input.artifacts.flatMap(artifact => artifact.payload.kind === "ASSESSMENT" ? [artifact.payload] : []);
  const solver = await blindSolveAssessment({ items: assessments.flatMap(assessment => assessment.items), specs: assessments.flatMap(assessment => assessment.specs),
    solve: async brief => (await input.complete({ provider: input.evaluate, responseFormat: "json", forceSmartTier: true,
      messages: [{ role: "user", content: buildPrompt(solverPrompt.key, { brief: JSON.stringify(brief) }) }],
      aiUsage: { route: "factory-blind-solver", feature: "curriculum", promptKey: solverPrompt.key, promptVersion: solverPrompt.version, promptHash: solverPrompt.hash } })).content });
  const evidence = input.artifacts.map(artifact => ({ id: artifact.contentHash, status: "ACTIVE" }));
  const reviews = [];
  for (const definition of BASE_AGENTS.filter(agent => agent.specialty !== "WAEC_ALIGNMENT")) {
    const provider = definition.specialty === "FACT_CHECK" ? input.critique : input.evaluate;
    // Registered at module load by the archives (A6): the text is the same expanded template this call built before.
    const prompt = getPrompt(`factory.${definition.promptKey}`, "1.0.0");
    const result = await input.complete({ provider, forceSmartTier: true, responseFormat: "json",
      messages: [{ role: "user", content: buildPrompt(prompt.key, { brief: JSON.stringify({ projection, evidence, replyRules: REVIEW_REPLY_RULES,
        solverAgreement: solver, priorAssessments: definition.specialty === "FACT_CHECK" ? reviews : [] }) }) }],
      aiUsage: { route: "factory-p2b-review", feature: "curriculum", promptKey: prompt.key, promptVersion: prompt.version, promptHash: prompt.hash } });
    const parsed = parseAIReviewResult(result.content);
    const validation = validateDeterministicAIReview({ parsed, availableEvidence: evidence,
      evidenceRequirements: { required: true }, minimumConfidence: 70, specialty: definition.specialty });
    if (!validation.passed || parsed.recommendation !== "APPROVE") throw new Error(`factory_ai_review_requires_revision:${definition.agentKey}`);
    reviews.push({ agentKey: definition.agentKey, provider, model: result.model, promptKey: prompt.key,
      promptVersion: prompt.version, promptHash: prompt.hash, parsed, validation, authority: "ADVISORY_ONLY" as const, approvalBasis: "AI_PLATFORM_REVIEW" as const });
  }
  return { solver, reviews, authority: "ADVISORY_ONLY" as const };
}
