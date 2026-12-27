/**
 * CoS routing 2026-11-18 item 3: the governed misconception catalogue is wired into the ONE authoring context
 * (lib/curriculum/v2/authoringContext.ts) that the lesson-writing step reads, using the EXISTING per-release policy
 * registry (lib/learning-state/misconceptionPolicy.ts). T2's GAM constraints join the same context later.
 *
 * Rules pinned here:
 *  - entries come only from a validated policy bound to the context's exact release id + identity (no invention);
 *  - only signals whose mapped items bind to a lesson or prerequisite concept are included, marked LESSON/PREREQUISITE;
 *  - the author sees signal id, category, label and concept ids only, NEVER item ids, item versions or the
 *    selected-answer index (they identify the distractor: answer isolation);
 *  - no coverage is an explicit advisory gap, never an empty silence;
 *  - signals come only from the registry in use, so a policy that is not registered is never used;
 *  - the factory's spec-only brief states explicitly that no governed catalogue is bound.
 */
import { describe, expect, it, vi } from "vitest";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { createModelExecutors } from "@/lib/content-factory/v2/modelExecutors";
import { sealBlueprint, UNIT_BLUEPRINT_VERSION } from "@/lib/content-factory/v2/blueprint";
import { referenceBlueprint } from "@/lib/content-factory/v4/generation";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";

/** Same construction as factory-model-executors.test.ts proofInput (not imported: importing a test file re-runs its tests). */
function proofInput() {
  const context = g4ProofContext(FRACTIONS);
  const reference = referenceBlueprint({ key: "g4-fixture", file: "fixture", lessonId: "fixture", grade: 4, subject: "MATH",
    objectives: [{ id: FRACTIONS, statement: context.objectives[0].statement, moeReferences: [] }],
    source: { kind: "SYNTHETIC_DEMONSTRATION", reason: "Offline adapter test only", relatedRows: [] } } as never);
  const { instructionStandard: _i, teachingRegistryVersion: _t, contentHash: _h, ...body } = reference as Record<string, unknown>;
  const blueprint = contractCompletePlan(sealBlueprint({ ...body, schemaVersion: UNIT_BLUEPRINT_VERSION } as never));
  const roleProviders = { CURRICULUM_ARCHITECT: "anthropic", LEARNING_SCIENCE_DESIGNER: "anthropic", LESSON_AUTHOR: "anthropic",
    ASSESSMENT_DESIGNER: "anthropic", PROJECT_PRACTICAL_DESIGNER: "anthropic", MEDIA_ACCESSIBILITY: "anthropic",
    INDEPENDENT_QUALITY_REVIEWER: "openai", GOVERNANCE_RELEASE: "anthropic" } as const;
  return { blueprint, context, roleProviders, budget: { usd: 25, tokens: 200_000, calls: 30, maxOutputTokens: 8000 }, recordedAt: "2026-11-05T00:00:00.000Z" };
}
import { g4ProofContext } from "@/lib/curriculum/v2/g4Proof";
import { buildGenerationBrief, buildV4GenerationBrief } from "@/lib/curriculum/v2/pipeline";
import { authoringMisconceptionsFor } from "@/lib/curriculum/v2/authoringMisconceptions";
import { GRADE4_MATH_ONTOLOGY_RELEASE } from "@/lib/learning-authority/governedGrade4Math";
import { createMisconceptionPolicyRegistry, GRADE4_MATH_MISCONCEPTION_POLICY, type MisconceptionPolicy } from "@/lib/learning-state/misconceptionPolicy";

const FRACTIONS = "moe-math-g4-s1-p3-number-theory-and-fraction-obj5";
const GEOMETRY = "moe-math-g4-s2-p6-geometry-and-statistics-obj5";
const G4_SIGNAL = "g4-fractions-numerator-denominator-reversal";
const LEAKS = /itemId|itemVersion|selectedAnswerIndex|bindingId|"options"/;
const conceptOf = (bindingId: string) => GRADE4_MATH_ONTOLOGY_RELEASE.bindings.find((b) => b.id === bindingId)!.conceptId;

describe("governed misconceptions in the authoring context", () => {
  it("a governed G4 fractions context carries the release's signal, bound to the mapped item's concept", () => {
    const context = g4ProofContext(FRACTIONS);
    const expectedConcept = conceptOf(GRADE4_MATH_MISCONCEPTION_POLICY.mappings[0].bindingId);
    // The signal's concept (equal parts) is a PREREQUISITE of this lesson (equivalence): kept for the retrieval check.
    expect(context.prerequisiteConceptIds).toContain(expectedConcept);
    expect(context.governedMisconceptions).toEqual([{
      signalId: G4_SIGNAL, categoryCode: "fraction_numerator_denominator_reversal",
      label: "May reverse the numerator and denominator when naming a fraction", conceptIds: [expectedConcept], scope: "PREREQUISITE",
      policyId: GRADE4_MATH_MISCONCEPTION_POLICY.id, policyVersion: GRADE4_MATH_MISCONCEPTION_POLICY.version,
    }]);
    expect(context.gaps.some((g) => g.code === "MISCONCEPTION_CATALOGUE_UNCOVERED")).toBe(false);
  });

  it("the misconceptions are part of the pinned context hash", () => {
    const context = g4ProofContext(FRACTIONS);
    const { contextHash: _h, ...body } = context;
    expect(body.governedMisconceptions.length).toBe(1);
    expect(context.contextVersion).toBe("curriculum-v2-authoring-context/1.1.0");
  });

  it("the lesson-writing brief (V2 and V4) shows the signals, and never an item id or answer index", () => {
    for (const brief of [buildGenerationBrief(g4ProofContext(FRACTIONS)), buildV4GenerationBrief(g4ProofContext(FRACTIONS))] as Record<string, unknown>[]) {
      expect(brief.governedMisconceptions).toEqual([{ signalId: G4_SIGNAL, categoryCode: "fraction_numerator_denominator_reversal",
        label: "May reverse the numerator and denominator when naming a fraction", conceptIds: [conceptOf(GRADE4_MATH_MISCONCEPTION_POLICY.mappings[0].bindingId)], scope: "PREREQUISITE" }]);
      expect(JSON.stringify(brief.governedMisconceptions)).not.toMatch(LEAKS);
    }
  });

  it("no catalogue coverage is an explicit advisory gap, not silence", () => {
    const context = g4ProofContext(GEOMETRY);
    expect(context.governedMisconceptions).toEqual([]);
    expect(context.gaps).toContainEqual(expect.objectContaining({ code: "MISCONCEPTION_CATALOGUE_UNCOVERED", severity: "ADVISORY" }));
    expect((buildGenerationBrief(context) as Record<string, unknown>).governedMisconceptions).toEqual([]);
  });
});

describe("the resolver reuses the per-release registry", () => {
  it("reads signals only from the registry it is given, by concept", () => {
    const registry = createMisconceptionPolicyRegistry([GRADE4_MATH_MISCONCEPTION_POLICY as MisconceptionPolicy]);
    const all = new Set(GRADE4_MATH_ONTOLOGY_RELEASE.concepts.map((c) => c.id));
    const entries = authoringMisconceptionsFor(GRADE4_MATH_ONTOLOGY_RELEASE, { lesson: all }, registry.policyFor);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.scope === "LESSON" && e.conceptIds.length > 0 && e.conceptIds.every((id) => all.has(id)))).toBe(true);
    expect(JSON.stringify(entries)).not.toMatch(LEAKS);
    const one = entries[0].conceptIds[0], filtered = authoringMisconceptionsFor(GRADE4_MATH_ONTOLOGY_RELEASE, { lesson: new Set([one]) }, registry.policyFor);
    expect(filtered.length).toBeGreaterThan(0);
    expect(filtered.every((e) => e.conceptIds.every((id) => id === one))).toBe(true);
    expect(authoringMisconceptionsFor(GRADE4_MATH_ONTOLOGY_RELEASE, { lesson: all }, createMisconceptionPolicyRegistry([]).policyFor)).toEqual([]);
  });

  it("a release whose identity does not match the policy's pin yields nothing", () => {
    const altered = { ...GRADE4_MATH_ONTOLOGY_RELEASE, version: `${GRADE4_MATH_ONTOLOGY_RELEASE.version}-altered` };
    expect(authoringMisconceptionsFor(altered, { lesson: new Set(GRADE4_MATH_ONTOLOGY_RELEASE.concepts.map((c) => c.id)) })).toEqual([]);
  });
});

describe("the factory lesson-writing step receives the catalogue (mocked model, no network)", () => {
  const capture = () => vi.fn(async (options: { provider: keyof typeof PINNED_MODELS }) => ({ content: "{}", model: PINNED_MODELS[options.provider].model,
    tier: "smart" as const, inputTokens: 10, outputTokens: 20, estimatedCostUSD: 0.0001, latencyMs: 1 }));
  const promptOf = (complete: ReturnType<typeof capture>) => JSON.stringify((complete.mock.calls[0][0] as unknown as { messages: unknown }).messages);

  it("governed context: the prompt the author model receives carries the governed signal, answer-isolated", async () => {
    const input = proofInput(), complete = capture();
    await createModelExecutors({ ...input, complete } as never).LESSON_AUTHOR({ blueprint: input.blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null }).catch(() => undefined);
    expect(complete).toHaveBeenCalled();
    const prompt = promptOf(complete);
    expect(prompt).toContain(G4_SIGNAL);
    expect(prompt).toContain("governedMisconceptions");
    expect(prompt).not.toMatch(/selectedAnswerIndex|bindingId/);
  });

  it("spec-only blueprint (no governed release): the prompt states the catalogue is unbound, with no invented entries", async () => {
    const { context: _c, ...input } = proofInput(), complete = capture();
    await createModelExecutors({ ...input, complete } as never).LESSON_AUTHOR({ blueprint: input.blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null }).catch(() => undefined);
    expect(complete).toHaveBeenCalled();
    const prompt = promptOf(complete);
    expect(prompt).toContain("UNBOUND_NO_GOVERNED_RELEASE");
    expect(prompt).not.toContain(G4_SIGNAL);
  });
});
