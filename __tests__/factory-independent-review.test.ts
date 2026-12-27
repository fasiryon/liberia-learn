import { describe, expect, it, vi } from "vitest";
import { buildItems } from "./assessment-v2/fixtures";
import { blindSolveAssessment, assertIndependentRouting, runFactoryReviewPanel } from "@/lib/content-factory/v2/independentReview";
import { AI_REVIEW_DIMENSIONS } from "@/lib/curriculum/review/aiEvidenceValidator";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import type { FactoryArtifact } from "@/lib/content-factory/v2/types";
import { assertNativeCurriculumV2Approval } from "@/lib/curriculum/v2/governance";
import { FACTORY_ROLES, blueprintRef } from "@/lib/content-factory/v2/blueprint";
import { createModelExecutors, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { referenceBlueprint } from "@/lib/content-factory/v4/generation";
import { PRIMARY_MATH_RECIPES } from "@/lib/content-factory/v4/primaryMath/batch";
import { supportLesson } from "@/lib/content-factory/v4/support/lessonAuthor";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";

/** The review panel accepts only the pre-checked, budgeted completion issued by createModelExecutors (Package Contract v2). */
const gatedPlan = () => contractCompletePlan(referenceBlueprint(supportLesson(PRIMARY_MATH_RECIPES.find(r => r.spec.orderId === "GO-G04-P1-MATH-U1")!.spec)));
function gated(raw: ModelFactoryInput["complete"]) {
  const blueprint = gatedPlan();
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map(role => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as ModelFactoryInput["roleProviders"];
  return createModelExecutors({ blueprint, roleProviders, critiqueProvider: "grok", complete: raw, recordedAt: "2026-11-10T00:00:00.000Z",
    budget: { usd: 10, tokens: 200_000, calls: 30, maxOutputTokens: 8000 } }).complete;
}

describe("independent model families and blind answer solving", () => {
  it.each(["anthropic", "openai", "grok"] as const)("refuses %s reviewing its own family", provider => {
    expect(() => assertIndependentRouting([provider], [provider])).toThrow("factory_reviewer_family_not_independent");
  });
  it("accepts explicit independent families and refuses missing provider assignments", () => {
    expect(() => assertIndependentRouting(["anthropic"], ["openai", "grok"])).not.toThrow();
    expect(() => assertIndependentRouting([], ["openai"])).toThrow("factory_routing_incomplete");
  });
  it("sends only the learner-safe projection and uses the existing scorer to compare answers", async () => {
    const { single, singleSpec } = buildItems();
    const solve = vi.fn(async payload => {
      const bytes = JSON.stringify(payload);
      for (const forbidden of ["specs", "key", "correctOptionId", "explanation", "moderationNotes", singleSpec.explanation]) expect(bytes).not.toContain(forbidden);
      return JSON.stringify({ responses: [{ itemId: single.itemId, itemVersion: single.version, response: { kind: "SINGLE_SELECT", optionId: "a" } }] });
    });
    expect(await blindSolveAssessment({ items: [single], specs: [singleSpec], solve })).toMatchObject({ agreed: 1, keyed: 1 });
    expect(solve).toHaveBeenCalledOnce();
  });
  it("hard-fails disagreement, missing, duplicate and invented answers", async () => {
    const { single, singleSpec } = buildItems();
    const answer = { itemId: single.itemId, itemVersion: single.version, response: { kind: "SINGLE_SELECT", optionId: "b" } };
    for (const responses of [[answer], [], [answer, answer], [{ ...answer, itemId: "invented" }]]) {
      await expect(blindSolveAssessment({ items: [single], specs: [singleSpec], solve: async () => JSON.stringify({ responses }) })).rejects.toThrow(/factory_solver_/);
    }
  });
  it("does not pretend rubric-marked tasks have independently verified answer keys", async () => {
    const { worked, rubricSpec } = buildItems();
    const solve = vi.fn();
    await expect(blindSolveAssessment({ items: [worked], specs: [rubricSpec], solve })).rejects.toThrow("factory_solver_no_keyed_items");
    expect(solve).not.toHaveBeenCalled();
  });
  it("routes the existing P2B specialists independently and keeps their recommendations advisory", async () => {
    const { single, singleSpec } = buildItems();
    const contentHash = "a".repeat(64);
    const artifact = { id: "assessment", version: "1.0.0", contentHash, blueprint: blueprintRef(gatedPlan()),
      payload: { kind: "ASSESSMENT", items: [single], specs: [singleSpec], form: { items: [{ itemId: single.itemId, points: 1 }] } } } as unknown as FactoryArtifact; // partial fixture: only the fields the panel reads
    const complete = vi.fn(async options => {
      const content = options.aiUsage.promptKey.includes("answer-key-solver")
        ? JSON.stringify({ responses: [{ itemId: single.itemId, itemVersion: single.version, response: { kind: "SINGLE_SELECT", optionId: "a" } }] })
        : JSON.stringify({ recommendation: "APPROVE", confidence: 90, rationale: "Synthetic fixture comparison only",
          dimensions: Object.fromEntries(AI_REVIEW_DIMENSIONS.map(key => [key, { status: "PASS", severity: "NONE", rationale: "Fixture evidence", evidenceRefs: [contentHash] }])) });
      return { content, model: PINNED_MODELS[options.provider].model, tier: "smart" as const, inputTokens: 20, outputTokens: 30, estimatedCostUSD: 0.001, latencyMs: 2 };
    });
    const result = await runFactoryReviewPanel({ artifacts: [artifact], authors: ["anthropic"], evaluate: "openai", critique: "grok", complete: gated(complete) });
    expect(result.reviews).toHaveLength(3);
    expect(complete.mock.calls.map(call => call[0].provider)).toEqual(["openai", "openai", "openai", "grok"]);
    expect(result.reviews.every(review => review.authority === "ADVISORY_ONLY" && review.approvalBasis === "AI_PLATFORM_REVIEW")).toBe(true);
    for (const [options] of complete.mock.calls) expect(JSON.stringify(options.messages)).not.toMatch(/correctOptionId|moderationNotes|acceptedAnswers/);
  });
  it.each(["APPROVED", "REAPPROVED", "REINSTATED"])("AI evidence cannot assign native %s or impersonate qualified human approval", eventType => {
    const base = { native: true, writersEnabled: true, eventType, actorType: "AI", actorUserId: "invented-user", hasQualification: true,
      reviewAuthority: "PLATFORM", nativeSnapshotSchemaVersion: 2, revisionSnapshotSchemaVersion: 2 };
    expect(() => assertNativeCurriculumV2Approval({ ...base, approvalBasis: "AI_PLATFORM_REVIEW" })).toThrow("REQUIRES_HUMAN_REVIEW");
    expect(() => assertNativeCurriculumV2Approval({ ...base, approvalBasis: "HUMAN_REVIEW" })).toThrow("REQUIRES_QUALIFIED_HUMAN");
    expect(() => assertNativeCurriculumV2Approval({ ...base, actorType: "USER", approvalBasis: "HUMAN_REVIEW" })).not.toThrow();
  });
});
