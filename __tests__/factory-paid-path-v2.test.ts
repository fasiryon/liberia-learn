/**
 * Package Contract v2 step 3e (CoS rulings 1, 2026-11-12): the paid path runs through runPackageV2, so the blind
 * solver and the rubric reviewer are gated model calls whose results become run-bound evidence, and live eligibility
 * requires a checkPackageV2 PASS. Keyless: every completion here is a mock; no provider is called. LIVE2-A stays HOLD.
 */
import { describe, expect, it, vi } from "vitest";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { FACTORY_ROLES, sealBlueprint, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { isLiveEligible, validatePackagePlan, type PlanValidation } from "@/lib/content-factory/v2/packageContract";
import { replayModelProof, runModelFactory, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { contractCompletePackage, g4Base } from "./fixtures/factory/contractCompletePackage";

const plan = () => contractCompletePlan(g4Base());
const reseal = (b: UnitBlueprint, change: (body: Omit<UnitBlueprint, "contentHash">) => Omit<UnitBlueprint, "contentHash">) => { const { contentHash: _h, ...body } = b; return sealBlueprint(change(body)); };
const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as ModelFactoryInput["roleProviders"];
const config = (blueprint: UnitBlueprint, complete: ModelFactoryInput["complete"]): ModelFactoryInput => ({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", complete,
  recordedAt: "2026-11-13T00:00:00.000Z", budget: { usd: 10, tokens: 400_000, calls: 30, maxOutputTokens: 8000 } });
const reply = (content: string) => vi.fn(async (request: any) => ({ content, model: PINNED_MODELS[request.provider as keyof typeof PINNED_MODELS].model,
  tier: "smart" as const, inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0.0001, latencyMs: 1 }));

describe("isLiveEligible requires a checkPackageV2 PASS", () => {
  it("no check, or a check that is not PASS, is never live-eligible", async () => {
    const p = validatePackagePlan(plan());
    expect(isLiveEligible(p, null)).toBe(false);
    const { check } = await contractCompletePackage(plan(), { review: (_id, v) => ({ ...v, ALIGNMENT: "REVISE" }) });
    expect(check.status).toBe("REVISION_REQUIRED");
    expect(isLiveEligible(p, check)).toBe(false);
  });
  it("a PASS is still not live while timed components wait for the D-RET scheduler", async () => {
    const { check } = await contractCompletePackage(plan());
    expect(check.status).toBe("PASS");
    const p = validatePackagePlan(plan());
    expect(p.deliveryPending.length).toBeGreaterThan(0);
    expect(isLiveEligible(p, check)).toBe(false);
    const delivered = { ...p, deliveryPending: [] } as PlanValidation;
    expect(isLiveEligible(delivered, check)).toBe(true);
    expect(isLiveEligible({ ...delivered, problems: ["component_missing:QUIZ"], valid: false } as PlanValidation, check)).toBe(false);
  });
  it("deferred content requirements (maxPoints, safety, second marker) do not block a PASS from counting", async () => {
    const p = { ...validatePackagePlan(plan()), deliveryPending: [], valid: false, problems: ["contract_requirement_unenforceable:maxPoints:quiz"] } as PlanValidation;
    const { check } = await contractCompletePackage(plan());
    expect(isLiveEligible(p, check)).toBe(true);
  });
});

describe("runModelFactory runs the contract's post-check (keyless mocks only)", () => {
  it("a blocking plan problem is still refused with zero provider calls", async () => {
    const complete = reply('{"resources":[]}');
    await expect(runModelFactory(config(g4Base(), complete))).rejects.toThrow(/^factory_plan_invalid:/);
    expect(complete).not.toHaveBeenCalled();
  });
  it("a plan whose only open items are deferred content checks reaches the providers (the post-check enforces them)", async () => {
    const b = reseal(plan(), (body) => ({ ...body, packageRequirements: { sourceSpec: body.sources[0] as never, generationState: "SPEC_ONLY", demoOnly: true, humanApproved: false,
      mode: "TRADITIONAL_45", durationMinutes: 45, phases: [{ phase: "TEACH", minutes: 45, what: "fixture pacing" }],
      assessments: [{ id: "quiz", resourceId: body.resources.find((r) => r.kind === "QUIZ")!.id, items: 6, keyRequired: true, rubricRequired: false, onlineScoring: true,
        teacherObservationOnly: false, secondMarkerRequired: false, maxPoints: 6 }],
      answerValidation: { keyedItemsMin: 1, solverFamilyMustDifferFromAuthor: true }, safety: [], misconceptions: [], integrationRequirements: {}, standardsStatus: "UNREVIEWED_NOT_CLAIMED" } as never }));
    expect(validatePackagePlan(b).problems).toEqual(["contract_requirement_unenforceable:maxPoints:quiz"]);
    const complete = reply('{"resources":[]}');
    const proof = await runModelFactory(config(b, complete));
    expect(complete).toHaveBeenCalled();
    expect(proof.packageCheck.status).toBe("REVISION_REQUIRED");
    expect(proof.liveEligible).toBe(false);
  });
  it("the proof carries the package check, bound to its run id; a failed authoring run is never live-eligible", async () => {
    const proof = await runModelFactory(config(plan(), reply('{"resources":[]}')));
    expect(proof.packageCheck).toMatchObject({ status: "REVISION_REQUIRED", runId: proof.runId, humanReview: "PENDING", isLearningEvidence: false });
    expect(proof.runId).toMatch(/^model-[a-f0-9]{16}-[a-f0-9]{12}$/);
    expect(proof.liveEligible).toBe(false);
  });
  it("replays byte-identically (the run id is deterministic and the package check is part of the proof hash)", async () => {
    const proof = await runModelFactory(config(plan(), reply('{"resources":[]}')));
    const replayed = await replayModelProof(proof);
    expect(replayed.proofHash).toBe(proof.proofHash);
    expect(JSON.stringify(replayed.packageCheck)).toBe(JSON.stringify(proof.packageCheck));
  });
});
