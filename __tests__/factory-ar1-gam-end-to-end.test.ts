/**
 * Q4 slice 2 end-to-end on the REGISTERED AR1 order (CoS 12-07), keyless: order -> factory package (mock providers) ->
 * the two Assessment V2 forms GAM REGISTER accepts, one per delivery window. Fixtures: synthetic AR1 items
 * (ar1MockAuthored.ts) and a STRUCTURAL lesson (ar1StructuralLesson.ts: multiplication wording with AR1 ids; drives the
 * pipeline only, never delivered). No key, no provider, no spend. It proves plumbing and form structure, not content quality.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { GAM_DEMO_LABEL, toGamAssessment } from "@/lib/content-factory/v2/gamAssessmentAdapter";
import { checkAnswerProtection } from "@/lib/content-factory/v2/admissionEvidence";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_AUTHORED } from "./fixtures/factory/ar1MockAuthored";
import { AR1_SIGNAL, ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const run = async () => {
  const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-07T00:00:00.000Z",
    complete: mockProviders(blueprint, { authored: AR1_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(),
      teacherGuideExtra: `Misconception ${AR1_SIGNAL} (structural mock): ask how many equal groups there are before naming the fraction.` }),
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return { blueprint, proof };
};
const itemsOf = (bp: { assessmentPlan: { id: string; itemIds: string[] }[] }, ...ids: string[]) => bp.assessmentPlan.filter((t) => ids.includes(t.id)).flatMap((t) => t.itemIds).sort();

describe("AR1 end-to-end (keyless): order -> package -> one GAM form per delivery window", () => {
  it("the registered AR1 order yields a package that PASSes the package check, with every resource generated", async () => {
    const { blueprint, proof } = await run();
    expect(proof.packageCheck.status).toBe("PASS");
    expect(proof.result.artifacts.map((a) => a.id).sort()).toEqual(blueprint.resources.map((r) => r.id).sort());
    expect(checkAnswerProtection(blueprint, proof.result.artifacts).status).toBe("PASS");
  });

  it("quiz part A (CORE_45) and the follow-up (FOLLOW_UP_15) are two separate GAM candidates with exactly their own items", async () => {
    const { blueprint, proof } = await run();
    const partA = toGamAssessment({ blueprint, artifacts: proof.result.artifacts, resourceId: "g4-frac-obj4-quiz", window: "CORE_45" });
    const followUp = toGamAssessment({ blueprint, artifacts: proof.result.artifacts, resourceId: "g4-frac-obj4-quiz-followup", window: "FOLLOW_UP_15" });
    expect([partA.label, followUp.label]).toEqual([GAM_DEMO_LABEL, GAM_DEMO_LABEL]);
    expect([...partA.provenance.itemIds].sort()).toEqual(itemsOf(blueprint, "g4-frac-obj4-quiz-selected", "g4-frac-obj4-quiz-produced"));
    expect([...followUp.provenance.itemIds].sort()).toEqual(itemsOf(blueprint, "g4-frac-obj4-quiz-explain"));
    expect(partA.provenance.blueprintContentHash).toBe(blueprint.contentHash);
  });

  it("the generated forms honour AR1 v8's scoring bases: quiz part A all KEYED, the follow-up scored by RUBRIC", async () => {
    const { blueprint, proof } = await run();
    const policy = blueprint.packageRequirements!.orderV11!.markingAuthority;
    expect(policy.quiz.scoringPolicy).toMatch(/^KEYED/);
    expect(policy["quiz-followup"].scoringPolicy).toMatch(/^ANALYTIC_RUBRIC/);
    const partA = toGamAssessment({ blueprint, artifacts: proof.result.artifacts, resourceId: "g4-frac-obj4-quiz", window: "CORE_45" });
    const followUp = toGamAssessment({ blueprint, artifacts: proof.result.artifacts, resourceId: "g4-frac-obj4-quiz-followup", window: "FOLLOW_UP_15" });
    expect(partA.assessment.specs.every((s) => s.key.kind !== "RUBRIC")).toBe(true);
    expect(followUp.assessment.specs.every((s) => s.key.kind === "RUBRIC")).toBe(true);
  });

  it("the structural lesson is labelled as such (it must never be mistaken for AR1's lesson)", () => {
    expect(String(ar1StructuralLessonCandidate().title)).toMatch(/^STRUCTURAL MOCK/);
  });
});
