/**
 * Step 1 (founder directive 2026-11-10 Decision 2; Package Contract v2 §2.2): the fail-closed pre-generation validator.
 * The PAID factory path validates the whole PLAN - layer A components A1-A11, the layer-B profile, required task
 * families, objective coverage, key/rubric/second-marker requirements, declared item counts, supported execution paths,
 * and declared requirements the validator cannot evaluate - BEFORE any executor runs, any provider call is made or any
 * allocation is reserved. Refusal: factory_plan_invalid with the full problem list. Keyless: `complete` is a vi.fn that
 * must not be called on an invalid plan. Content rules (finished content, renderable, answerable) are post-generation.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { FACTORY_ROLES, parseBlueprint, sealBlueprint, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { COMPONENT_IDS, PACKAGE_CONTRACT_VERSION, isLiveEligible, validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { runFactoryReviewPanel } from "@/lib/content-factory/v2/independentReview";
import * as modelExecutorsModule from "@/lib/content-factory/v2/modelExecutors";
import { replayHistoricalProof } from "@/lib/content-factory/v2/modelExecutors";
import { blueprintRef } from "@/lib/content-factory/v2/blueprint";
import { GRADE4_MATH_MISCONCEPTION_POLICY } from "@/lib/learning-state/misconceptionPolicy";
import { createModelExecutors, runModelFactory, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { referenceBlueprint } from "@/lib/content-factory/v4/generation";
import { PRIMARY_MATH_RECIPES } from "@/lib/content-factory/v4/primaryMath/batch";
import { archivedProof, hasArchivedProof } from "./fixtures/factory/archivedProof";
import { supportLesson } from "@/lib/content-factory/v4/support/lessonAuthor";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";

const g9 = (): UnitBlueprint => parseBlueprint(JSON.parse(readFileSync("curriculum/g9-specs-v1/sealed-inputs-r2/g9-science-u1-trad45.json", "utf8")));
const g4 = (): UnitBlueprint => referenceBlueprint(supportLesson(PRIMARY_MATH_RECIPES.find((r) => r.spec.orderId === "GO-G04-P1-MATH-U1")!.spec));
const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as ModelFactoryInput["roleProviders"];
const config = (blueprint: UnitBlueprint, complete: ModelFactoryInput["complete"]): ModelFactoryInput => ({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", complete,
  recordedAt: "2026-11-10T00:00:00.000Z", budget: { usd: 10, tokens: 200_000, calls: 30, maxOutputTokens: 8000 } });
const mock = () => vi.fn(async (request: any) => ({ content: '{"resources":[]}', model: PINNED_MODELS[request.provider as keyof typeof PINNED_MODELS].model,
  tier: "smart" as const, inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0.0001, latencyMs: 1 }));
const reseal = (b: UnitBlueprint, change: (body: Omit<UnitBlueprint, "contentHash">) => Omit<UnitBlueprint, "contentHash">) => { const { contentHash: _h, ...body } = b; return sealBlueprint(change(body)); };

describe("step 1: plan pre-check (Package Contract v2), before any executor, provider call or reservation", () => {
  it("the current G4 one-lesson pilot plan is refused, with every missing component named", () => {
    const v = validatePackagePlan(g4());
    expect(v).toMatchObject({ contractVersion: PACKAGE_CONTRACT_VERSION, profileId: "liberialearn-profile/3-5-math/2.0.0", valid: false });
    expect(v.problems).toEqual(expect.arrayContaining(["component_missing:CLASSWORK", "component_missing:QUIZ", "component_missing:HOMEWORK",
      "component_missing:RETENTION_REVIEW", "component_missing:TRANSFER_TASK", "component_missing:EXTENSION", "component_missing:REASONING_TASK",
      "component_missing:TEACHER_RESOURCES", "excellence:BP-RETENTION"]));
    expect(v.components.LESSON).toBe("PRESENT");
  });
  it("the sealed G9 Science trad45 (r2) plan is refused: missing families, the F2 homework rubric loss, unenforceable integrations", () => {
    const v = validatePackagePlan(g9());
    expect(v.profileId).toBe("liberialearn-profile/9-12-science/2.0.0");
    expect(v.problems).toEqual(expect.arrayContaining(["component_missing:RETENTION_REVIEW", "component_missing:REASONING_TASK",
      "requirement_rubric_task_missing:homework", expect.stringMatching(/^contract_requirement_unenforceable:integration:/)]));
  });
  it.each([["G4 one-lesson pilot plan", g4], ["sealed G9 Science trad45 plan", g9]])("runModelFactory refuses the %s with zero provider calls", async (_label, plan) => {
    const complete = mock();
    await expect(runModelFactory(config(plan(), complete))).rejects.toThrow(/^factory_plan_invalid:/);
    expect(complete).not.toHaveBeenCalled();
  });
  it("executors created directly cannot make a paid call or reserve budget on an invalid plan", async () => {
    const complete = mock(), blueprint = g9();
    const executors = createModelExecutors(config(blueprint, complete));
    await expect(executors.CURRICULUM_ARCHITECT({ blueprint, attempt: 1, dependencies: [], previousFailures: [], quality: null })).rejects.toThrow(/^factory_plan_invalid:/);
    expect(complete).not.toHaveBeenCalled();
    expect(executors.receipts).toEqual([]);
    expect(executors.transcript).toEqual([]);
  });
  it("a contract-complete plan passes: every component accounted for, timed delivery listed as pending, and the factory proceeds", async () => {
    const plan = contractCompletePlan(g4());
    const v = validatePackagePlan(plan);
    expect(v.problems).toEqual([]);
    expect(v.valid).toBe(true);
    expect(Object.keys(v.components).sort()).toEqual([...COMPONENT_IDS].sort());
    expect(v.components).toMatchObject({ QUALITY_AND_PROVENANCE: "PRODUCED_AT_RUNTIME", PREREQUISITE_DIAGNOSTIC: "NOT_APPLICABLE", RETENTION_REVIEW: "PRESENT" });
    // Step 5 (12-03): delayed retention (>= 7 days) is bound to the D-RET scheduler; END_OF_LESSON transfer/extension stay pending.
    expect(v.deliveryPending.length).toBeGreaterThanOrEqual(2);
    expect(v.deliveryPending.every((p) => !/retention/i.test(p))).toBe(true);
    const complete = mock();
    await runModelFactory(config(plan, complete));
    expect(complete).toHaveBeenCalled();
  });
  it("refuses each declared-requirement violation by name (never a silent downgrade)", () => {
    const ok = contractCompletePlan(g4());
    const withRequirements = (assessments: any[], keyedItemsMin: number) => reseal(ok, (b) => ({ ...b, packageRequirements: {
      sourceSpec: b.sources[0] as any, generationState: "SPEC_ONLY", demoOnly: true, humanApproved: false, mode: "TRADITIONAL_45", durationMinutes: 45,
      phases: [{ phase: "TEACH", minutes: 45, what: "fixture" }], assessments, answerValidation: { keyedItemsMin, solverFamilyMustDifferFromAuthor: true },
      safety: [], misconceptions: [], integrationRequirements: {}, standardsStatus: "UNREVIEWED_NOT_CLAIMED" } as any, schemaVersion: "unit-blueprint/2.2.0" as any }));
    const resource = (kind: string) => ok.resources.find((r) => r.kind === kind)!.id;
    const req = (id: string, kind: string, over: Record<string, unknown>) => ({ id, resourceId: resource(kind), items: 1, keyRequired: false, rubricRequired: false,
      onlineScoring: true, teacherObservationOnly: false, secondMarkerRequired: false, ...over });
    const problems = (b: UnitBlueprint) => validatePackagePlan(b).problems;
    expect(problems(withRequirements([req("quiz", "QUIZ", { keyRequired: true })], 1))).toEqual([]);
    expect(problems(withRequirements([req("quiz", "QUIZ", { keyRequired: true })], 99))).toEqual([expect.stringMatching(/^keyed_items_below_min:\d+<99$/)]);
    expect(problems(withRequirements([req("quiz", "QUIZ", { rubricRequired: true })], 1))).toEqual(["requirement_rubric_task_missing:quiz"]);
    expect(problems(withRequirements([req("classwork", "CLASSWORK", { secondMarkerRequired: true })], 1))).toEqual(["requirement_second_marker_without_rubric_task:classwork", "contract_requirement_unenforceable:secondMarker_item_flag:classwork"]);
    expect(problems(withRequirements([req("quiz", "QUIZ", { items: 9 })], 1))).toEqual(["requirement_item_count_below_declared:quiz:6<9"]);
    expect(problems(withRequirements([req("quiz", "QUIZ", { tolerancePoints: 1 })], 1))).toEqual(["requirement_tolerance_without_second_marker:quiz"]);
  });
  it("refuses an unsupported execution path and a grade band x subject without an executable profile", () => {
    const ok = contractCompletePlan(g4());
    const bad = reseal(ok, (b) => ({ ...b, assessmentPlan: b.assessmentPlan.map((t) => t.kind === "EXTENDED_REASONING" ? { ...t, scoring: "KEYED" as const } : t) }));
    expect(validatePackagePlan(bad).problems).toEqual(expect.arrayContaining([expect.stringMatching(/^execution_path_unsupported:.*EXTENDED_REASONING\/KEYED$/)]));
    const grade7 = reseal(ok, (b) => ({ ...b, grade: 7 }));
    expect(validatePackagePlan(grade7).problems).toContain("profile_missing:6-8:MATH");
  });
});

const walk = (dir: string, out: string[] = []): string[] => { for (const n of readdirSync(dir)) { const p = join(dir, n);
  if (statSync(p).isDirectory()) { if (n !== "node_modules") walk(p, out); } else if (/\.(ts|tsx|mjs|cjs)$/.test(n)) out.push(p); } return out; };
const posix = (f: string) => f.split("\\").join("/");

describe("security-auditor REVISE on a9fce1b6 (P1-1, P1-2, P2-1..P2-6)", () => {
  const ok = () => contractCompletePlan(g4());
  const problems = (b: UnitBlueprint) => validatePackagePlan(b).problems;
  it("P1-1 a scored or required task with zero items is refused, and the profile's per-component minimums apply without packageRequirements", () => {
    const hollow = reseal(ok(), (b) => ({ ...b, assessmentPlan: b.assessmentPlan.map((t) => t.optional ? t : { ...t, itemIds: [] }) }));
    expect(problems(hollow)).toEqual(expect.arrayContaining([expect.stringMatching(/^task_without_items:/), "component_missing:QUIZ", "component_missing:RETENTION_REVIEW"]));
    expect(validatePackagePlan(hollow).valid).toBe(false);
    const thin = reseal(ok(), (b) => ({ ...b, assessmentPlan: b.assessmentPlan.map((t) => t.resourceId.endsWith("-quiz") ? { ...t, itemIds: t.itemIds.slice(0, 1) } : t) }));
    expect(problems(thin)).toContain("component_items_below_profile:QUIZ:2<4");
  });
  it("P1-2 every declared spec field has a rule or is refused: EXAM variant, maxPoints, second-marker flag, safety, ungoverned misconceptions", () => {
    const exam = parseBlueprint(JSON.parse(readFileSync("curriculum/g9-specs-v1/sealed-inputs-r2/g9-science-u1-exam.json", "utf8")));
    expect(problems(exam)).toEqual(expect.arrayContaining(["contract_variant_unsupported:EXAM", expect.stringMatching(/^contract_requirement_unenforceable:maxPoints:/),
      expect.stringMatching(/^contract_requirement_unenforceable:secondMarker_item_flag:/)]));
    expect(problems(g9())).toEqual(expect.arrayContaining(["contract_requirement_unenforceable:safety_content", expect.stringMatching(/^misconception_ungoverned:/)]));
  });
  it("P2-1 isLiveEligible is the single live decision and is false for every plan today (timed delivery not yet built)", () => {
    for (const plan of [g4(), g9(), ok()]) expect(isLiveEligible(validatePackagePlan(plan), null)).toBe(false);
    expect(validatePackagePlan(ok()).valid).toBe(true); // valid for KEYLESS generation only
    const offenders = ["lib", "scripts", "app"].flatMap((root) => walk(root)).map(posix)
      .filter((f) => !f.endsWith("lib/content-factory/v2/packageContract.ts") && /deliveryPending/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
  it("P2-2 a plan with no REQUIRED objective is refused", () => {
    const none = reseal(ok(), (b) => ({ ...b, objectives: b.objectives.map((o) => ({ ...o, kind: "LIBERIALEARN_EXTENSION" as const, scope: "OPTIONAL_EXTENSION" as const })) }));
    expect(problems(none)).toContain("no_required_objectives");
  });
  it("P2-3 the selected-response share is computed over distinct ITEMS, not tasks", () => {
    const heavy = reseal(ok(), (b) => ({ ...b, assessmentPlan: b.assessmentPlan.map((t) => t.kind === "SELECTED_RESPONSE" ? { ...t, itemIds: Array.from({ length: 20 }, (_, i) => `${t.id}-sr-${i}`) } : t) }));
    expect(problems(heavy)).toEqual([expect.stringMatching(/^profile_selected_share_exceeded:20\/\d+>0\.6$/)]);
  });
  it("P2-4 distinct item ids: a reused id is refused unless it is a retention re-ask, which counts once", () => {
    const base = ok();
    const quizItem = base.assessmentPlan.find((t) => t.resourceId.endsWith("-quiz"))!.itemIds[0];
    const reused = reseal(base, (b) => ({ ...b, assessmentPlan: b.assessmentPlan.map((t) => t.resourceId.endsWith("-homework") && t.kind !== "EXTENDED_REASONING" ? { ...t, itemIds: [quizItem, ...t.itemIds.slice(1)] } : t) }));
    expect(problems(reused)).toContain(`item_id_reused:${quizItem}`);
    const reask = reseal(base, (b) => ({ ...b, assessmentPlan: b.assessmentPlan.map((t) => t.kind === "DELAYED_RETRIEVAL" ? { ...t, itemIds: [quizItem] } : t) }));
    expect(problems(reask).filter((p) => p.startsWith("item_id_reused"))).toEqual([]);
  });
  it("P2-5 the review panel refuses a raw (ungated) completion; the gate cannot be minted outside modelExecutors", async () => {
    const raw = mock();
    await expect(runFactoryReviewPanel({ artifacts: [], authors: ["anthropic"], evaluate: "openai", critique: "grok", complete: raw })).rejects.toThrow("factory_paid_call_ungated");
    expect(raw).not.toHaveBeenCalled();
    // Re-audit P2-1: no exported issuer; the only gate-related export checks, it never issues.
    expect(Object.keys(modelExecutorsModule).filter((k) => /gate|issue/i.test(k))).toEqual(["assertPaidCallGated"]);
    expect(existsSync("lib/content-factory/v2/paidCallGate.ts")).toBe(false);
  });
  it("re-audit P2-2 a gated completion is bound to its blueprint: artifacts of another blueprint are refused", async () => {
    const raw = mock(), plan = ok();
    const { complete } = createModelExecutors(config(plan, raw));
    const foreign = reseal(plan, (b) => ({ ...b, version: "9.9.9" }));
    await expect(runFactoryReviewPanel({ artifacts: [{ blueprint: blueprintRef(foreign) } as any], authors: ["anthropic"], evaluate: "openai", critique: "grok", complete }))
      .rejects.toThrow("factory_paid_call_blueprint_mismatch");
    expect(raw).not.toHaveBeenCalled();
  });
  it("re-audit P2-4 runModelFactory's proof carries liveEligible:false (timed delivery not built)", async () => {
    const proof = await runModelFactory(config(ok(), mock()));
    expect(proof.liveEligible).toBe(false);
  });
  it("re-audit P2-5 an EXTENSION with zero items does not satisfy A7", () => {
    const hollow = reseal(ok(), (b) => ({ ...b, assessmentPlan: b.assessmentPlan.map((t) => t.kind === "EXTENSION" ? { ...t, itemIds: [] } : t) }));
    expect(problems(hollow)).toEqual(expect.arrayContaining([expect.stringMatching(/^task_without_items:.*extension/), "component_missing:EXTENSION"]));
  });
  it("re-audit P2-6 one retention item covers at most one objective", () => {
    const base = ok();
    expect(base.objectives.filter((o) => o.scope === "REQUIRED").length).toBeGreaterThan(1);
    const shared = reseal(base, (b) => { const all = b.objectives.filter((o) => o.scope === "REQUIRED").map((o) => o.id);
      const retention = b.assessmentPlan.filter((t) => t.kind === "DELAYED_RETRIEVAL");
      return { ...b, assessmentPlan: [...b.assessmentPlan.filter((t) => t.kind !== "DELAYED_RETRIEVAL"), { ...retention[0], objectiveIds: all, itemIds: [retention[0].itemIds[0]] }] }; });
    expect(problems(shared)).toEqual(expect.arrayContaining([expect.stringMatching(/^component_items_below_profile:RETENTION:.*:0<1$/)]));
  });
  it("re-audit P2-7 governed signals are keyed by profile: a G4 Math signal on a G9 Science plan is refused", () => {
    const g4Signal = GRADE4_MATH_MISCONCEPTION_POLICY.definitions[0].id;
    const science = reseal(g9(), (b) => ({ ...b, packageRequirements: { ...b.packageRequirements!, misconceptions: [g4Signal] } }));
    expect(problems(science)).toContain(`misconception_ungoverned:${g4Signal}`);
    const math = reseal(ok(), (b) => b); // G4 plan without packageRequirements: nothing to map
    expect(problems(math).filter((p) => p.startsWith("misconception_ungoverned"))).toEqual([]);
  });
  it.skipIf(!hasArchivedProof)("P2-6 the pre-v2 recorded proof replays keylessly as HISTORY: integrity verified, recorded REVISION_REQUIRED, current gate refusal", () => {
    const recorded = archivedProof();
    const history = replayHistoricalProof(recorded);
    expect(history).toMatchObject({ history: true, recordedStatus: "REVISION_REQUIRED" });
    expect(history.gateRefusal).toEqual(expect.arrayContaining(["component_missing:QUIZ"]));
    expect(() => replayHistoricalProof({ ...recorded, proofHash: "0".repeat(64) })).toThrow("factory_replay_hash_mismatch");
  });
});
