/**
 * Q4 slice 2 (CoS 12-07, M1): the factory package's END_OF_LESSON quiz becomes the exact candidate Assessment V2 that GAM's
 * REGISTER accepts (parseCandidateAssessmentV2 + validateDefinition/validateForm/validateItem, the same checks GAM runs),
 * labelled SYNTHETIC_DEMO_NOT_ACCEPTED_CURRICULUM and bound to the artifact and blueprint content hashes. The adapter never
 * invents a sub-form: a form whose items are not exactly one delivery window's tasks is refused (rescaling a scoring
 * blueprint is Assessment V2 design, T2's authority). Keyless G4 v2 proof with mock providers: no key, no spend.
 */
import { describe, expect, it } from "vitest";
import { parseCandidateAssessmentV2 } from "@/lib/assessment/v2/parse";
import { validateDefinition, validateForm, validateItem } from "@/lib/assessment/v2/validator";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { GAM_DEMO_LABEL, toGamAssessment } from "@/lib/content-factory/v2/gamAssessmentAdapter";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { g4Base } from "./fixtures/factory/contractCompletePackage";
import { mockProviders } from "./fixtures/factory/mockProviders";

const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as ModelFactoryInput["roleProviders"];
const proofOf = async () => { const b = contractCompletePlan(g4Base());
  return { b, proof: await runModelFactory({ manifestProvenance: "FIXTURE", blueprint: b, roleProviders, critiqueProvider: "grok", complete: mockProviders(b), recordedAt: "2026-11-13T00:00:00.000Z",
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } }) }; };
const QUIZ = "g4-math-three-digit-products-quiz";
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const key = (i: { itemId: string; version: string }) => `${i.itemId}@${i.version}`;

describe("factory quiz -> GAM candidate Assessment V2", () => {
  it("produces exactly the candidate GAM REGISTER accepts, with zero validator issues, label and content-hash provenance", async () => {
    const { b, proof } = await proofOf();
    const out = toGamAssessment({ blueprint: b, artifacts: proof.result.artifacts, resourceId: QUIZ });
    expect(out.label).toBe(GAM_DEMO_LABEL);
    const parsed = parseCandidateAssessmentV2(out.assessment);
    const items = new Map(parsed.items.map((i) => [key(i), i]));
    const issues = [...validateDefinition(parsed.definition).issues, ...validateForm(parsed.form, parsed.definition, items).issues,
      ...parsed.items.flatMap((i) => validateItem(i, parsed.specs.find((s) => s.itemId === i.itemId && s.itemVersion === i.version)).issues)];
    expect(issues).toEqual([]);
    const artifact = proof.result.artifacts.find((a) => a.id === QUIZ)!;
    expect(out.provenance).toMatchObject({ resourceId: QUIZ, artifactContentHash: artifact.contentHash, blueprintContentHash: b.contentHash, window: null });
    const expected = b.assessmentPlan.filter((t) => t.resourceId === QUIZ && t.timing === "END_OF_LESSON").flatMap((t) => t.itemIds).sort();
    expect([...out.provenance.itemIds].sort()).toEqual(expected);
  });
  it("refuses a resource with no end-of-lesson tasks, a missing resource and a non-assessment artifact", async () => {
    const { b, proof } = await proofOf();
    expect(() => toGamAssessment({ blueprint: b, artifacts: proof.result.artifacts, resourceId: "g4-math-three-digit-products-classwork" })).toThrow("gam_adapter_no_end_of_lesson_tasks");
    expect(() => toGamAssessment({ blueprint: b, artifacts: proof.result.artifacts, resourceId: "nope" })).toThrow("gam_adapter_artifact_missing");
    const lesson = proof.result.artifacts.find((a) => a.payload.kind === "LESSON")!;
    expect(() => toGamAssessment({ blueprint: b, artifacts: proof.result.artifacts, resourceId: lesson.id })).toThrow("gam_adapter_not_assessment");
  });
  it("refuses an artifact the Assessment V2 validators reject (never hands GAM an invalid form)", async () => {
    const { b, proof } = await proofOf();
    const artifacts = clone(proof.result.artifacts);
    const quiz: any = artifacts.find((a) => a.id === QUIZ)!;
    // Parses cleanly, but the form pinned the item's hash before this edit: only the Assessment V2 validators catch it.
    quiz.payload.items[0].stimulus.prompt = `${quiz.payload.items[0].stimulus.prompt} (edited after the form was sealed)`;
    expect(() => toGamAssessment({ blueprint: b, artifacts, resourceId: QUIZ })).toThrow(/^gam_adapter_invalid:/);
  });
  it("refuses a form containing items the end-of-lesson tasks do not bind", async () => {
    const { b, proof } = await proofOf();
    const bp: any = clone(b);
    bp.assessmentPlan.find((t: any) => t.id === "g4-math-three-digit-products-quiz-produced").timing = "IN_LESSON";
    expect(() => toGamAssessment({ blueprint: bp, artifacts: proof.result.artifacts, resourceId: QUIZ })).toThrow("gam_adapter_form_spans_delivery_windows");
  });
});

describe("order 1.1 delivery windows (quiz part A)", () => {
  const withWindows = (b: any, windows: Record<string, string | null>) => { const bp = clone(b);
    bp.packageRequirements = { ...(bp.packageRequirements ?? {}), orderV11: { evidenceWindows: windows } }; return bp; };
  it("a form whose items are exactly the window's tasks is served for that window", async () => {
    const { b, proof } = await proofOf();
    const bp = withWindows(b, { "g4-math-three-digit-products-quiz-selected": "CORE_45", "g4-math-three-digit-products-quiz-produced": "CORE_45" });
    expect(toGamAssessment({ blueprint: bp, artifacts: proof.result.artifacts, resourceId: QUIZ, window: "CORE_45" }).provenance.window).toBe("CORE_45");
  });
  it("a form spanning two windows (part A + follow-up on one quiz) is refused, never cut into an invented sub-form", async () => {
    const { b, proof } = await proofOf();
    const bp = withWindows(b, { "g4-math-three-digit-products-quiz-selected": "CORE_45", "g4-math-three-digit-products-quiz-produced": "FOLLOW_UP_15" });
    expect(() => toGamAssessment({ blueprint: bp, artifacts: proof.result.artifacts, resourceId: QUIZ, window: "CORE_45" })).toThrow("gam_adapter_form_spans_delivery_windows");
  });
  it("with 1.1 windows a window must be named, and an unknown window is refused", async () => {
    const { b, proof } = await proofOf();
    const bp = withWindows(b, { "g4-math-three-digit-products-quiz-selected": "CORE_45", "g4-math-three-digit-products-quiz-produced": "CORE_45" });
    expect(() => toGamAssessment({ blueprint: bp, artifacts: proof.result.artifacts, resourceId: QUIZ })).toThrow("gam_adapter_window_required");
    expect(() => toGamAssessment({ blueprint: bp, artifacts: proof.result.artifacts, resourceId: QUIZ, window: "LUNCH" })).toThrow("gam_adapter_no_end_of_lesson_tasks");
  });
});
