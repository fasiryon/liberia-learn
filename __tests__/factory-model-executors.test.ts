import { readFileSync } from "fs";
import { describe, expect, it, vi } from "vitest";
import { FACTORY_ROLES, sealBlueprint, UNIT_BLUEPRINT_VERSION } from "@/lib/content-factory/v2/blueprint";
import { referenceBlueprint } from "@/lib/content-factory/v4/generation";
import { g4ProofContext } from "@/lib/curriculum/v2/g4Proof";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { createModelExecutors, runModelFactory, replayModelProof, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { PRIMARY_MATH_RECIPES } from "@/lib/content-factory/v4/primaryMath/batch";
import { authorPrimaryMath } from "@/lib/content-factory/v4/primaryMath/lessonAuthor";
import { archivedProof, hasArchivedProof } from "./fixtures/factory/archivedProof";
import { supportLesson } from "@/lib/content-factory/v4/support/lessonAuthor";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";

const objectiveId = "moe-math-g4-s1-p3-number-theory-and-fraction-obj5";
export function proofInput(): Omit<ModelFactoryInput, "complete"> {
  const context = g4ProofContext(objectiveId);
  const reference = referenceBlueprint({ key: "g4-fixture", file: "fixture", lessonId: "fixture", grade: 4, subject: "MATH",
    objectives: [{ id: objectiveId, statement: context.objectives[0].statement, moeReferences: [] }],
    source: { kind: "SYNTHETIC_DEMONSTRATION", reason: "Offline adapter test only", relatedRows: [] } });
  const { instructionStandard: _i, teachingRegistryVersion: _t, contentHash: _h, ...body } = reference;
  // Package Contract v2: the paid path refuses incomplete plans, so the transport mechanics run on a contract-complete plan.
  const blueprint = contractCompletePlan(sealBlueprint({ ...body, schemaVersion: UNIT_BLUEPRINT_VERSION }));
  const roleProviders = { CURRICULUM_ARCHITECT: "anthropic", LEARNING_SCIENCE_DESIGNER: "anthropic", LESSON_AUTHOR: "anthropic",
    ASSESSMENT_DESIGNER: "anthropic", PROJECT_PRACTICAL_DESIGNER: "anthropic", MEDIA_ACCESSIBILITY: "anthropic",
    INDEPENDENT_QUALITY_REVIEWER: "openai", GOVERNANCE_RELEASE: "anthropic" } as const;
  return { blueprint, context, roleProviders, budget: { usd: 25, tokens: 200_000, calls: 30, maxOutputTokens: 8000 },
    recordedAt: "2026-11-05T00:00:00.000Z" };
}

const lesson = () => readFileSync("curriculum/v2/g4-math/candidates/equivalent-fractions.json", "utf8");
const completion = (content = lesson()) => vi.fn(async options => ({ content, model: PINNED_MODELS[options.provider].model,
  tier: "smart" as const, inputTokens: 10, outputTokens: 20, estimatedCostUSD: 0.0001, latencyMs: 7 }));

describe("existing factory model executors", () => {
  it("HISTORY: the one-lesson G4 plan is now refused before any call", async () => {
    if (hasArchivedProof) expect(archivedProof().result).toMatchObject({ status: "REVISION_REQUIRED" });
    const recipe = PRIMARY_MATH_RECIPES.find(recipe => recipe.spec.grade === 4)!;
    const current = supportLesson(recipe.spec);
    const { context: _context, ...config } = proofInput();
    const refused = vi.fn();
    await expect(runModelFactory({ manifestProvenance: "FIXTURE", ...config, blueprint: referenceBlueprint(current), complete: refused })).rejects.toThrow(/^factory_plan_invalid:.*component_missing:QUIZ/);
    expect(refused).not.toHaveBeenCalled();
  });
  it("generates a modern Grade 4 lesson draft on a contract-complete plan without inventing an ontology release", async () => {
    const recipe = PRIMARY_MATH_RECIPES.find(recipe => recipe.spec.grade === 4)!;
    const current = supportLesson(recipe.spec);
    const blueprint = contractCompletePlan(referenceBlueprint(current));
    const { context: _context, ...config } = proofInput();
    const candidate = authorPrimaryMath(current);
    const complete = vi.fn(async options => ({ content: options.aiUsage?.promptKey === "curriculum.v2.lesson" ? JSON.stringify(candidate) : '{"resources":[]}',
      model: PINNED_MODELS[options.provider].model, tier: "smart" as const, inputTokens: 100, outputTokens: 200, estimatedCostUSD: 0.001, latencyMs: 3 }));
    const proof = await runModelFactory({ manifestProvenance: "FIXTURE", ...config, blueprint, complete });
    expect(proof.result.artifacts).toHaveLength(1);
    expect(proof.result.artifacts[0].payload).toEqual({ kind: "LESSON", candidate });
    expect(proof.receipts.some(receipt => receipt.promptVersion === "1.2.0")).toBe(true);
    // The lesson is generated; the assessment role's empty mock output then fails its planned resource set (content
    // for the other components comes with the step 4 G4 v2 fixture executors).
    expect(proof.result.status).toBe("FAILED");
    // M1 C2: one request per planned resource, so each empty response is refused with its own attributable code.
    const assessmentIds = blueprint.resources.filter(r => r.role === "ASSESSMENT_DESIGNER").map(r => r.id);
    expect(proof.result.events.filter(event => event.status === "FAILED").map(event => [event.role, event.error]))
      .toEqual([["ASSESSMENT_DESIGNER", assessmentIds.map(id => `schema_too_small@resources:${id}`).join(";")]]);
    expect(JSON.stringify(proof.result.artifacts[0])).not.toContain('"APPROVED_RELEASE"');
    expect(await replayModelProof(proof)).toEqual(proof);
  });
  it("calls the governed generator with the blueprint-bound context and pins provenance", async () => {
    const input = proofInput(), complete = completion();
    const executors = createModelExecutors({ ...input, complete });
    const drafts = await executors.LESSON_AUTHOR({ blueprint: input.blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null });
    expect(drafts[0].payload.kind).toBe("LESSON");
    expect(complete.mock.calls[0][0]).toMatchObject({ provider: "anthropic", aiUsage: { promptKey: "curriculum.v2.lesson" } });
    expect(complete.mock.calls[0][0].messages[1].content).toContain(objectiveId);
    expect(executors.receipts[0]).toMatchObject({ provider: "anthropic", promptKey: "curriculum.v2.lesson", promptVersion: "1.0.0", latencyMs: 7 });
    expect(executors.receipts[0].responseHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("uses the explicitly sealed 1.3 registry in the model brief", async () => {
    const recipe = PRIMARY_MATH_RECIPES.find(recipe => recipe.spec.grade === 4)!;
    const blueprint = contractCompletePlan(sealBlueprint({ ...referenceBlueprint(supportLesson(recipe.spec)), instructionStandard: "liberialearn-v4-instruction/1.1.0", teachingRegistryVersion: "teaching-blocks/1.3.0" }));
    const { context: _context, ...config } = proofInput();
    const complete = completion("{}");
    const executors = createModelExecutors({ ...config, blueprint, complete });
    await expect(executors.LESSON_AUTHOR({ blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null })).rejects.toThrow("factory_lesson_rejected");
    expect(complete.mock.calls[0][0].messages[1].content).toContain('"blockRegistry":"teaching-blocks/1.3.0"');
  });
  it("refuses a call before spending beyond the reserved worst-case budget", async () => {
    const input = proofInput(), complete = completion();
    const executors = createModelExecutors({ ...input, complete, budget: { ...input.budget, usd: 0.0000001 } });
    await expect(executors.LESSON_AUTHOR({ blueprint: input.blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null })).rejects.toThrow("factory_budget_exhausted");
    expect(complete).not.toHaveBeenCalled();
  });
  it("rejects strict-parse authority injection", async () => {
    const input = proofInput(), complete = completion(JSON.stringify({ ...JSON.parse(lesson()), approved: true }));
    const executors = createModelExecutors({ ...input, complete });
    await expect(executors.LESSON_AUTHOR({ blueprint: input.blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null })).rejects.toThrow("factory_lesson_rejected");
  });
  it("refuses a context from another objective before a model call", async () => {
    const input = proofInput(), complete = completion();
    const executors = createModelExecutors({ ...input, complete, context: g4ProofContext("moe-math-g4-s2-p5-measurement-obj9") });
    await expect(executors.LESSON_AUTHOR({ blueprint: input.blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null })).rejects.toThrow("factory_context_binding_mismatch");
    expect(complete).not.toHaveBeenCalled();
  });
  it("cannot execute more than one repair and never runs a release model", async () => {
    const input = proofInput(), complete = completion();
    const executors = createModelExecutors({ ...input, complete });
    const task = { blueprint: input.blueprint, dependencies: [], attempt: 3, previousFailures: [], quality: null };
    await expect(executors.LESSON_AUTHOR(task)).rejects.toThrow("factory_repair_limit");
    expect(await executors.GOVERNANCE_RELEASE({ ...task, attempt: 1 })).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  });
  it("counts failed calls, sanitizes provider errors and can replay the refusal", async () => {
    const input = proofInput();
    const complete = vi.fn().mockRejectedValue(new Error("sk-simulated-provider-error-never-record-this"));
    const proof = await runModelFactory({ manifestProvenance: "FIXTURE", ...input, complete });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(proof.result.status).toBe("FAILED");
    expect(proof.receipts).toHaveLength(2);
    expect(proof.receipts.every(receipt => receipt.status === "FAILED_UNKNOWN_USAGE" && receipt.estimatedCostUSD === null)).toBe(true);
    expect(JSON.stringify(proof)).not.toContain("sk-simulated");
    expect(await replayModelProof(proof)).toEqual(proof);
  });
  it("enforces call and token caps before the next transport call", async () => {
    const input = proofInput(), complete = completion();
    const executors = createModelExecutors({ ...input, complete, budget: { ...input.budget, calls: 1 } });
    const task = { blueprint: input.blueprint, dependencies: [], attempt: 1, previousFailures: [], quality: null };
    await executors.LESSON_AUTHOR(task);
    await expect(executors.LESSON_AUTHOR({ ...task, attempt: 2 })).rejects.toThrow("factory_budget_exhausted");
    expect(complete).toHaveBeenCalledOnce();
    const capped = createModelExecutors({ ...input, complete, budget: { ...input.budget, tokens: 1 } });
    await expect(capped.LESSON_AUTHOR(task)).rejects.toThrow("factory_budget_exhausted");
    expect(complete).toHaveBeenCalledOnce();
  });
  it("replays a manager rejection and receipts without weakening existing academic gates", async () => {
    const input = proofInput();
    const complete = completion('{"resources":[]}');
    complete.mockImplementation(async options => ({ content: options.aiUsage?.promptKey === "curriculum.v2.lesson" ? lesson() : '{"resources":[]}',
      model: PINNED_MODELS[options.provider].model, tier: "smart", inputTokens: 10, outputTokens: 20, estimatedCostUSD: 0.0001, latencyMs: 7 }));
    const proof = await runModelFactory({ manifestProvenance: "FIXTURE", ...input, complete });
    expect(proof.authority).toBe("AI_DRAFT_ONLY");
    expect(proof.result.events.filter(event => event.status === "FAILED").map(event => event.error).join(";")).toContain("instructional_fading_missing");
    expect(proof.transcript.length).toBeGreaterThan(0);
    expect(proof.result.status).not.toMatch(/APPROVED|PUBLISHED|RELEASED/);
    expect(await replayModelProof(proof)).toEqual(proof);
    expect(await replayModelProof(proof)).toEqual(proof);
  });
});
