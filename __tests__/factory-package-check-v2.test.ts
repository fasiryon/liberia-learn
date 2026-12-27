/**
 * Package Contract v2, work order steps 2-3: post-generation enforcement (checkPackageV2) on evidence that only the
 * runner (runPackageV2) can issue. The same plan rules as the pre-check run on the generated package, plus the content
 * rules that need generated content (contract §2.0, §2.1, §5). A failure is REVISION_REQUIRED with evidence; nothing is
 * repaired by lowering a requirement.
 *
 * Step-2 audit (REVISE, 2026-11-12) is covered here: P1-1 caller-supplied evidence, P1-2 independence by registered
 * family from the run log, P2-a normalisation and wider scan, P2-b typed model answer, P2-c item-bound ACTIVITY, P2-d
 * profile keyed minimum; plus CoS: evidence of run A is refused for run B on an identical blueprint.
 *
 * Packages come from the real keyless factory with fixture executors (contract §8 target 3); every content change goes
 * through an executor, so the evidence is genuine for what is checked. The legacy checkPackage report is unchanged.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sealBlueprint, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import * as packageCheckModule from "@/lib/content-factory/v2/packageCheck";
import { checkPackageV2, normaliseContent, PACKAGE_CHECK_V2_VERSION, runPackageV2 } from "@/lib/content-factory/v2/packageCheck";
import { COMPONENT_IDS, validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import { checkPackage } from "@/lib/content-factory/v2/quality";
import { GRADE4_MATH_MISCONCEPTION_POLICY } from "@/lib/learning-state/misconceptionPolicy";
import type { AssessmentItemV2, ProtectedScoringSpec } from "@/lib/assessment/v2/types";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { contractCompletePackage, g4Base, type FixtureOptions } from "./fixtures/factory/contractCompletePackage";

const plan = () => contractCompletePlan(g4Base());
const reseal = (b: UnitBlueprint, change: (body: Omit<UnitBlueprint, "contentHash">) => Omit<UnitBlueprint, "contentHash">) => { const { contentHash: _h, ...body } = b; return sealBlueprint(change(body)); };
const generated = async (options: FixtureOptions = {}, blueprint = plan()) => ({ blueprint, ...(await contractCompletePackage(blueprint, options)) });
const problemsOf = async (options: FixtureOptions = {}, blueprint = plan()) => (await generated(options, blueprint)).check.problems;
const withRequirements = (b: UnitBlueprint, over: Record<string, unknown>, assessments: (b: UnitBlueprint) => unknown[]) => reseal(b, (body) => ({ ...body, packageRequirements: {
  sourceSpec: body.sources[0] as never, generationState: "SPEC_ONLY", demoOnly: true, humanApproved: false, mode: "TRADITIONAL_45", durationMinutes: 45,
  phases: [{ phase: "TEACH", minutes: 45, what: "fixture pacing" }], assessments: assessments(b), answerValidation: { keyedItemsMin: 1, solverFamilyMustDifferFromAuthor: true },
  safety: [], misconceptions: [], integrationRequirements: {}, standardsStatus: "UNREVIEWED_NOT_CLAIMED", ...over } as never }));
const quizRequirement = (b: UnitBlueprint, over: Record<string, unknown> = {}) => ({ id: "quiz", resourceId: b.resources.find((r) => r.kind === "QUIZ")!.id, items: 6,
  keyRequired: true, rubricRequired: false, onlineScoring: true, teacherObservationOnly: false, secondMarkerRequired: false, ...over });
/** Edit the n-th item (and its spec) of one assessment kind. */
const editItem = (kind: string, n: number, change: (item: AssessmentItemV2, spec: ProtectedScoringSpec) => { item?: Partial<AssessmentItemV2>; spec?: Partial<ProtectedScoringSpec> }): FixtureOptions["editAssessment"] =>
  (k, items, specs) => k !== kind ? { items, specs } : ({
    items: items.map((item, i) => i === n ? { ...item, ...change(item, specs[i]).item } as AssessmentItemV2 : item),
    specs: specs.map((spec, i) => i === n ? { ...spec, ...change(items[i], spec).spec } as ProtectedScoringSpec : spec) });
const firstItemId = async (kind: string, n = 0) => { const { blueprint, artifacts } = await generated();
  const a = artifacts.find((x) => x.id === blueprint.resources.find((r) => r.kind === kind)!.id)!;
  return { id: a.id, itemId: a.payload.kind === "ASSESSMENT" ? a.payload.items[n].itemId : "" }; };

describe("the generated G4 v2 package passes checkPackageV2", () => {
  it("the keyless runner generates every planned resource, and the LEGACY checkPackage passes it", async () => {
    const { blueprint, result, artifacts } = await generated();
    expect(artifacts.map((a) => a.id).sort()).toEqual(blueprint.resources.map((r) => r.id).sort());
    expect(checkPackage(blueprint, artifacts).failures).toEqual([]);
    expect(result.status).toBe("AWAITING_HUMAN_REVIEW");
  });
  it("PASS with every A1-A11 component accounted for, human review PENDING, never learning evidence", async () => {
    const { check } = await generated();
    expect(check.problems).toEqual([]);
    expect(check).toMatchObject({ contractVersion: "liberialearn-package-contract/2.0.0", checkVersion: PACKAGE_CHECK_V2_VERSION, status: "PASS", runId: "fixture-run-0001",
      profileId: "liberialearn-profile/3-5-math/2.0.0", humanReview: "PENDING", isLearningEvidence: false });
    expect(Object.keys(check.components).sort()).toEqual([...COMPONENT_IDS].sort());
    expect(check.components).toMatchObject({ LESSON: "PRESENT", CLASSWORK: "PRESENT", QUIZ: "PRESENT", HOMEWORK: "PRESENT", RETENTION_REVIEW: "PRESENT",
      TRANSFER_TASK: "PRESENT", EXTENSION: "PRESENT", REASONING_TASK: "PRESENT", TEACHER_RESOURCES: "PRESENT", QUALITY_AND_PROVENANCE: "PRESENT", PREREQUISITE_DIAGNOSTIC: "NOT_APPLICABLE" });
    expect(check.counts).toMatchObject({ keyedSolved: 17, rubricReviewed: 2 });
    expect(check.packageHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it("is deterministic: the same run id gives a byte-identical evidence log and report", async () => {
    const a = await generated(), b = await generated();
    expect(JSON.stringify(a.evidence.log)).toBe(JSON.stringify(b.evidence.log));
    expect(JSON.stringify(a.check)).toBe(JSON.stringify(b.check));
  });
  it("an invalid plan is refused before any executor runs; a missing artifact is refused after generation", async () => {
    let called = 0;
    await expect(runPackageV2({ blueprint: g4Base(), runId: "fixture-run-invalid", executors: new Proxy({}, { get: () => async () => { called++; return []; } }) as never,
      actors: {}, solver: { actor: {} as never, solve: async () => [] }, rubricReviewer: { actor: {} as never, review: async () => ({}) } })).rejects.toThrow(/^factory_plan_invalid:/);
    expect(called).toBe(0);
    const { blueprint, artifacts, evidence, runId } = await generated();
    expect(checkPackageV2(blueprint, artifacts.filter((a) => !a.id.endsWith("-transfer")), evidence, { runId }).problems).toEqual(expect.arrayContaining([expect.stringMatching(/^resource_missing:.*-transfer$/)]));
  });
});

describe("P1-1: evidence is issued by the runner only, bound to this run and this blueprint", () => {
  it("a copied, edited or hand-built evidence object is refused", async () => {
    const { blueprint, artifacts, evidence, runId } = await generated();
    expect(Object.isFrozen(evidence) && Object.isFrozen(evidence.log) && Object.isFrozen(evidence.solverResponses)).toBe(true);
    const copy = JSON.parse(JSON.stringify(evidence));
    expect(checkPackageV2(blueprint, artifacts, copy, { runId }).problems).toContain("evidence_not_issued");
    expect(checkPackageV2(blueprint, artifacts, { ...evidence }, { runId }).problems).toContain("evidence_not_issued");
    // No export can issue evidence (the same pattern as the paid-call gate).
    expect(Object.keys(packageCheckModule).filter((k) => /issue|mint|seal|register/i.test(k))).toEqual([]);
  });
  it("CoS: evidence issued for run A is refused for run B, even on an identical blueprint and identical artifacts", async () => {
    const a = await generated({ runId: "fixture-run-A-0001" }), b = await generated({ runId: "fixture-run-B-0001" });
    expect(a.artifacts.map((x) => x.contentHash)).toEqual(b.artifacts.map((x) => x.contentHash));
    expect(checkPackageV2(b.blueprint, b.artifacts, a.evidence, { runId: b.runId }).problems).toEqual(expect.arrayContaining(["evidence_run_mismatch", "receipt_chain_broken"]));
    expect(checkPackageV2(b.blueprint, b.artifacts, b.evidence, { runId: b.runId }).problems).toEqual([]);
  });
  it("evidence for another blueprint is refused", async () => {
    const a = await generated();
    const other = reseal(plan(), (body) => ({ ...body, version: "9.9.9" }));
    const b = await generated({}, other);
    expect(checkPackageV2(b.blueprint, b.artifacts, a.evidence, { runId: a.runId }).problems).toEqual(expect.arrayContaining(["evidence_blueprint_mismatch", "receipt_chain_broken"]));
  });
  it("an artifact the run did not author (changed after the run) has no receipt", async () => {
    const { blueprint, artifacts, evidence, runId } = await generated();
    const changed = artifacts.map((a) => a.id.endsWith("-quiz") ? { ...a, contentHash: "f".repeat(64) } : a);
    expect(checkPackageV2(blueprint, changed, evidence, { runId }).problems).toEqual(expect.arrayContaining([expect.stringMatching(/^artifact_without_receipt:.*-quiz$/)]));
  });
});

describe("P1-2: independence by normalised, registered family from the run log", () => {
  it.each([["the author family", "claude"], ["a case variant of it", " Claude "]])("a solver of %s is not independent", async (_l, family) => {
    expect(await problemsOf({ actors: { SOLVER: family } })).toContain("solver_not_independent");
  });
  it.each([["an empty", ""], ["a null", null], ["an unregistered", "fixture-made-up-family"]])("%s family is refused before the run", async (_l, family) => {
    await expect(generated({ actors: { SOLVER: family } })).rejects.toThrow("package_actor_family_unregistered:SOLVER");
    await expect(generated({ actors: { ASSESSMENT_DESIGNER: family } })).rejects.toThrow("package_actor_family_unregistered:ASSESSMENT_DESIGNER");
  });
  it("a rubric reviewer of an author's family is not independent", async () => {
    expect(await problemsOf({ actors: { RUBRIC_REVIEWER: "CLAUDE" } })).toEqual(expect.arrayContaining([expect.stringMatching(/^rubric_reviewer_not_independent:/)]));
  });
});

describe("AR-ANSWERABLE and AR-KEY-PRESERVED", () => {
  it("a keyed item the blind solver does not reproduce, or does not answer, is refused", async () => {
    const wrong = await problemsOf({ solve: (prompt, own) => prompt.includes("find 231") ? { kind: "NUMERIC", value: "1", unit: null } : own });
    expect(wrong).toEqual([expect.stringMatching(/^answer_key_unsolved:.*-quiz-produced-item-1$/)]);
    const skipped = await problemsOf({ solve: (prompt, own) => prompt.includes("find 231") ? undefined : own });
    expect(skipped).toEqual([expect.stringMatching(/^answer_key_unsolved:.*-quiz-produced-item-1$/)]);
  });
  it("the solver sees only the learner projection (no key, explanation or model answer)", async () => {
    let seen = "";
    await generated({ solve: (prompt, own) => { seen += prompt; return own; } });
    const { evidence } = await generated();
    expect(JSON.stringify(evidence.solverResponses)).not.toMatch(/explanation|modelAnswer|correctOptionId/);
    expect(seen).toContain("213 × 3");
  });
  it("a key changed between author attempts is refused (the first authored key is the reference)", async () => {
    const { itemId } = await firstItemId("QUIZ");
    // Attempt 1 is invalid (prompt removed) with key o2; attempt 2 is valid with the original key o1.
    const editAssessment: FixtureOptions["editAssessment"] = (kind, items, specs, attempt) => kind !== "QUIZ" || attempt > 1 ? { items, specs }
      : { items: items.map((i, n) => n === 0 ? { ...i, stimulus: { ...i.stimulus, prompt: "" } } : i), specs: specs.map((s, n) => n === 0 ? { ...s, key: { kind: "SINGLE_SELECT" as const, correctOptionId: "o2" } } : s) };
    expect(await problemsOf({ editAssessment, maxAttempts: 2 })).toEqual([`key_changed_since_authoring:${itemId}`]);
  });
});

describe("rubric items: AR-RUBRIC-PRESENT, typed model answer (P2-b), independent review (§5)", () => {
  it("a review that returns REVISE on any check blocks the package", async () => {
    const problems = await problemsOf({ review: (itemId, v) => itemId.endsWith("-reasoning-item-1") ? { ...v, LOW_LEVEL_CALIBRATION: "REVISE" } : v });
    expect(problems).toEqual([expect.stringMatching(/^rubric_review_revise:.*-reasoning-item-1:LOW_LEVEL_CALIBRATION$/)]);
  });
  it("a rubric item without a typed modelAnswer is refused, even with a long moderation note", async () => {
    const problems = await problemsOf({ editAssessment: editItem("HOMEWORK", 3, () => ({ spec: { modelAnswer: undefined, moderationNotes: [`${"A long moderation note that is not a model answer. ".repeat(3)}`] } })) });
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/^model_answer_missing:.*-reasoning-item-1$/)]));
  });
  it("a rubric that is not analytic (one level per criterion) is refused", async () => {
    const problems = await problemsOf({ editAssessment: editItem("HOMEWORK", 3, (_i, s) => s.key.kind !== "RUBRIC" ? {} : ({ spec: { maxPoints: 2,
      key: { kind: "RUBRIC", rubric: { ...s.key.rubric, criteria: s.key.rubric.criteria.map((c) => ({ ...c, levels: [{ points: 1, descriptor: `${c.title} done.` }] })) } } } })) });
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/^rubric_not_analytic:/)]));
  });
});

describe("AR-FINISHED-CONTENT (P2-a: normalised, case-insensitive, wider scan)", () => {
  it.each([["TODO: write the question"], ["todo write the question"], ["Create 5 questions about multiplying by 3."], ["Add three more questions like this one."],
    ["The teacher should explain regrouping here."], ["[insert a word problem]"], ["{{prompt}}"], ["e.g. a sum"], ["T\u200BO\u200BD\u200BO finish this question"],
    ["Find 213 × 3 &lt;!-- placeholder --&gt;"], ["Find 213 × 3 <!-- draft -->"], ["\uFF34\uFF2F\uFF24\uFF2F: full-width"]])("refuses a learner-facing item prompt of %j", async (prompt) => {
    const problems = await problemsOf({ editAssessment: editItem("QUIZ", 0, (i) => ({ item: { stimulus: { ...i.stimulus, prompt } } })), solve: (_p, own) => own ?? { kind: "SINGLE_SELECT", optionId: "o1" } });
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/^content_not_finished:.*-quiz:/)]));
  });
  it("normalises before the floor: zero-width padding does not lift a stub over the floor", async () => {
    expect(normaliseContent("S\u200Bo\u200Bl\u200Bv\u200Be.")).toBe("Solve.");
    const problems = await problemsOf({ editAssessment: editItem("QUIZ", 0, (i) => ({ item: { stimulus: { ...i.stimulus, prompt: "Solve.\u200B\u200B\u200B\u200B\u200B\u200B\u200B\u200B" } } })),
      solve: (_p, own) => own ?? { kind: "SINGLE_SELECT", optionId: "o1" } });
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/^content_below_floor:.*:ITEM_PROMPT$/)]));
  });
  it("scans rubric descriptors", async () => {
    const rubric = await problemsOf({ editAssessment: editItem("HOMEWORK", 3, (_i, s) => s.key.kind !== "RUBRIC" ? {} : ({ spec: { key: { kind: "RUBRIC",
      rubric: { ...s.key.rubric, criteria: s.key.rubric.criteria.map((c, n) => n === 0 ? { ...c, levels: c.levels.map((l, m) => m === 0 ? { ...l, descriptor: "TBD" } : l) } : c) } } } })) });
    expect(rubric).toEqual(expect.arrayContaining([expect.stringMatching(/^content_not_finished:.*-homework:.*rubric/)]));
  });
  it("teacher wording is allowed in teacher documents; a placeholder there is refused", async () => {
    expect(await problemsOf({ teacherGuideExtra: "The teacher should model one product on the board before learners start." })).toEqual([]);
    expect(await problemsOf({ teacherGuideExtra: "TODO: add the safety note for this lesson." })).toEqual(expect.arrayContaining([expect.stringMatching(/^content_not_finished:.*-teacher-guide:/)]));
  });
});

describe("A2 classwork feedback (CoS ruling 2) and A9 governed signals", () => {
  const select = (optionFeedback?: { optionId: string; text: string }[], signals: { responsePattern: string; misconceptionId: string }[] = []): FixtureOptions => ({
    editAssessment: editItem("CLASSWORK", 0, (i) => ({ item: { itemType: "SINGLE_SELECT", stimulus: { ...i.stimulus, options: [{ optionId: "o1", text: "639" }, { optionId: "o2", text: "6,309" }, { optionId: "o3", text: "216" }] } },
      spec: { key: { kind: "SINGLE_SELECT", correctOptionId: "o1" }, misconceptionSignals: signals, ...(optionFeedback ? { optionFeedback } : {}) } })),
    solve: (prompt, own) => prompt.includes("find 213") ? { kind: "SINGLE_SELECT", optionId: "o1" } : own });
  const feedback = { o2: "6,309 puts the 3 tens in the hundreds place. 213 × 3 is 600 + 30 + 9 = 639.", o3: "216 adds 3 instead of multiplying by 3. Multiply each part of 213 by 3." };
  it("every wrong option needs final feedback text; a mapping is optional; an ungoverned signal is refused", async () => {
    const { itemId, id } = await firstItemId("CLASSWORK");
    expect(await problemsOf(select())).toEqual([`classwork_option_feedback_missing:${itemId}:o2`, `classwork_option_feedback_missing:${itemId}:o3`]);
    expect(await problemsOf(select([{ optionId: "o2", text: feedback.o2 }]))).toEqual([`classwork_option_feedback_missing:${itemId}:o3`]);
    expect(await problemsOf(select([{ optionId: "o2", text: feedback.o2 }, { optionId: "o3", text: feedback.o3 }]))).toEqual([]);
    expect(await problemsOf(select([{ optionId: "o2", text: feedback.o2 }, { optionId: "o3", text: "No." }]))).toEqual([`content_below_floor:${id}:${itemId}:o3:EXPLANATION`]);
    const governed = GRADE4_MATH_MISCONCEPTION_POLICY.definitions[0].id;
    expect(await problemsOf(select([{ optionId: "o2", text: feedback.o2 }, { optionId: "o3", text: feedback.o3 }], [{ responsePattern: "o2", misconceptionId: "made-up-signal" }, { responsePattern: "o3", misconceptionId: governed }])))
      .toEqual([`misconception_signal_ungoverned:${itemId}:made-up-signal`]);
  });
  it("a classwork item without a released correct-answer explanation is refused", async () => {
    expect(await problemsOf({ editAssessment: editItem("CLASSWORK", 0, (i) => ({ item: { feedbackPolicy: { ...i.feedbackPolicy, explanation: "NEVER" } } })) }))
      .toEqual([expect.stringMatching(/^classwork_feedback_missing:/)]);
  });
});

describe("declared requirements and profile minimums enforced on the package", () => {
  it("maxPoints: the generated form's points must equal the declared maximum (the runner defers it from the pre-check)", async () => {
    const ok = withRequirements(plan(), {}, (b) => [quizRequirement(b, { maxPoints: 6 })]);
    expect(validatePackagePlan(ok).problems).toEqual(["contract_requirement_unenforceable:maxPoints:quiz"]); // the plain pre-check still refuses
    expect(await problemsOf({}, ok)).toEqual([]);
    expect(await problemsOf({}, withRequirements(plan(), {}, (b) => [quizRequirement(b, { maxPoints: 7 })]))).toEqual(["requirement_max_points_mismatch:quiz:6!=7"]);
  });
  it("safety: each declared safety statement must appear in the lesson and in the teacher guide", async () => {
    const statement = "Keep the counting sticks on the desk.";
    const required = withRequirements(plan(), { safety: [statement] }, (b) => [quizRequirement(b)]);
    expect(await problemsOf({}, required)).toEqual(["safety_content_missing:LESSON:0", "safety_content_missing:TEACHER_GUIDE:0"]);
    expect(await problemsOf({ teacherGuideExtra: statement }, required)).toEqual(["safety_content_missing:LESSON:0"]);
  });
  it("P2-d: with nothing declared, the profile's keyed minimum applies (never vacuous)", async () => {
    const problems = await problemsOf({ solve: (prompt, own) => /find (231|417|129|312|240|175|234) |splits 324|what is 205|^Sample question: 24 ones|equals 405/.test(prompt) ? undefined : own });
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/^keyed_items_solved_below_min:\d+<4$/)]));
  });
  it("step 3d: the runner defers the second-marker requirement to the post-check, which names the unflagged item (see factory-second-marker.test.ts)", async () => {
    const b = withRequirements(plan(), {}, (p) => [{ ...quizRequirement(p), id: "homework", resourceId: p.resources.find((r) => r.kind === "HOMEWORK")!.id, items: 4, keyRequired: false, rubricRequired: true, secondMarkerRequired: true }]);
    expect(validatePackagePlan(b).problems).toContain("contract_requirement_unenforceable:secondMarker_item_flag:homework"); // the plain pre-check (paid path until 3e)
    expect(await problemsOf({}, b)).toEqual(expect.arrayContaining([expect.stringMatching(/^second_marker_flag_missing:/), expect.stringMatching(/^second_marker_manifest_missing:/)]));
  });
});

describe("A9 teacher resources", () => {
  it("the answer key must cover every keyed item; the teacher guide needs a marking guide", async () => {
    expect(await problemsOf({ editDocument: (kind, sections) => kind === "ANSWER_KEY" ? sections.slice(1) : sections })).toEqual([expect.stringMatching(/^answer_key_entry_missing:/)]);
    expect(await problemsOf({ editDocument: (kind, sections) => kind === "TEACHER_GUIDE" ? sections.filter((s) => !/marking/i.test(s.heading)) : sections })).toEqual(["marking_guide_missing"]);
  });
  it("a fabricated human approval is refused", async () => {
    const { blueprint, artifacts, evidence, runId } = await generated();
    expect(checkPackageV2(blueprint, artifacts, { ...evidence, humanReview: "APPROVED" as never }, { runId }).problems).toEqual(expect.arrayContaining(["human_review_not_pending", "evidence_not_issued"]));
  });
});

describe("compatibility", () => {
  // An exact count, so a reduced corpus cannot pass vacuously.
  const PRODUCT = "curriculum/factory-v4/drafts";
  const packagesIn = (root: string) => readdirSync(root, { withFileTypes: true }).filter((v) => v.isDirectory()).flatMap((v) => readdirSync(join(root, v.name)).map((d) => join(root, v.name, d))).filter((d) => existsSync(join(d, "factory-receipt.json")));
  it("the legacy checkPackage output is unchanged for every committed factory draft (drafts embed it)", () => {
    const dirs = packagesIn(PRODUCT);
    expect(dirs).toHaveLength(22);
    for (const dir of dirs) {
      const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
      expect(checkPackage(read("blueprint.json"), [read("factory-artifact.json")]), dir).toEqual(read("factory-receipt.json").quality);
    }
  });
});
