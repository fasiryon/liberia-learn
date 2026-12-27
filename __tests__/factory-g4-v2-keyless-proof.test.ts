/**
 * Package Contract v2, work order step 4: the G4 Math U1 v2 keyless full-package proof (contract section 8). The paid
 * path (runModelFactory -> runPackageV2) runs end to end with MOCK completions (no key, no network, no spend):
 *   1. an invalid plan is refused before any call;
 *   2. all A1-A11 are generated and stored;
 *   3. keys and rubrics are checked by an independent blind solver and rubric reviewer;
 *   4. the package passes checkPackageV2 (and the legacy checkPackage);
 *   5. the replay is byte-identical.
 * Target 6 (the app schedules and delivers timed components, D-RET) is a separate e2e: until it exists the proof is
 * never live-eligible. LIVE2-A stays HOLD.
 */
import { describe, expect, it } from "vitest";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { FACTORY_ROLES, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { COMPONENT_IDS, validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import { checkPackage } from "@/lib/content-factory/v2/quality";
import { replayModelProof, runModelFactory, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { g4Base } from "./fixtures/factory/contractCompletePackage";
import { mockProviders } from "./fixtures/factory/mockProviders";

const plan = () => contractCompletePlan(g4Base());
const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as ModelFactoryInput["roleProviders"];
const config = (blueprint: UnitBlueprint, complete: ModelFactoryInput["complete"]): ModelFactoryInput => ({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", complete,
  recordedAt: "2026-11-13T00:00:00.000Z", budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });

describe("step 4: G4 Math U1 v2 keyless full-package proof", () => {
  it("target 1: an invalid plan (the old one-lesson pilot) is refused before any provider call", async () => {
    const complete = mockProviders(g4Base());
    await expect(runModelFactory(config(g4Base(), complete))).rejects.toThrow(/^factory_plan_invalid:/);
    expect(complete.calls).toEqual([]);
  });

  it("targets 2-4: every A1-A11 component generated and stored; keys and rubrics independently checked; the package PASSes", async () => {
    const b = plan(), complete = mockProviders(b);
    const proof = await runModelFactory(config(b, complete));
    // 2: every planned resource is a stored artifact; every component accounted for.
    expect(proof.result.artifacts.map((a) => a.id).sort()).toEqual(b.resources.map((r) => r.id).sort());
    expect(Object.keys(proof.packageCheck.components).sort()).toEqual([...COMPONENT_IDS].sort());
    expect(proof.packageCheck.components).toMatchObject({ LESSON: "PRESENT", CLASSWORK: "PRESENT", QUIZ: "PRESENT", HOMEWORK: "PRESENT", RETENTION_REVIEW: "PRESENT",
      TRANSFER_TASK: "PRESENT", EXTENSION: "PRESENT", REASONING_TASK: "PRESENT", TEACHER_RESOURCES: "PRESENT", QUALITY_AND_PROVENANCE: "PRESENT", PREREQUISITE_DIAGNOSTIC: "NOT_APPLICABLE" });
    // 3: an independent blind solver and rubric reviewer, through the gated, budgeted path.
    expect(proof.packageCheck.counts).toMatchObject({ keyedSolved: 17, rubricReviewed: 2 });
    expect(complete.calls).toEqual(expect.arrayContaining(["SOLVER:openai", "RUBRIC_REVIEWER:grok"]));
    expect(complete.calls.filter((c) => c === "RUBRIC_REVIEWER:grok")).toHaveLength(2);
    const families = new Set(proof.receipts.map((r) => r.family));
    expect([...families].sort()).toEqual([PINNED_MODELS.anthropic.family, PINNED_MODELS.grok.family, PINNED_MODELS.openai.family].sort());
    expect(proof.receipts.every((r) => r.status === "COMPLETED")).toBe(true);
    // 4: the contract post-check and the legacy check both pass; the advisory panel ran because it passed.
    expect(proof.packageCheck.problems).toEqual([]);
    expect(proof.packageCheck.status).toBe("PASS");
    expect(checkPackage(b, proof.result.artifacts).failures).toEqual([]);
    expect(proof.result.status).toBe("AWAITING_HUMAN_REVIEW");
    expect(proof.reviewEvidence).toHaveLength(1);
    expect(proof.packageCheck).toMatchObject({ humanReview: "PENDING", isLearningEvidence: false, draftPolicies: [] });
  });

  it("target 5: the proof replays byte-identically, keylessly, from its own transcript", async () => {
    const b = plan();
    const proof = await runModelFactory(config(b, mockProviders(b)));
    const replayed = await replayModelProof(proof);
    expect(replayed.proofHash).toBe(proof.proofHash);
    expect(JSON.stringify(replayed)).toBe(JSON.stringify(proof));
  });

  it("target 6 is not met yet: the timed components need the D-RET scheduler, so the proof is never live-eligible", async () => {
    const b = plan();
    const proof = await runModelFactory(config(b, mockProviders(b)));
    expect(proof.packageCheck.status).toBe("PASS");
    expect(validatePackagePlan(b).deliveryPending.length).toBeGreaterThan(0);
    expect(proof.liveEligible).toBe(false);
  });
});
