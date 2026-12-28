/**
 * TEST-ONLY. Generates a Package Contract v2 package for a contract-complete G4 plan (contractCompletePlan) through the
 * real keyless factory (runFactory, authoringOnly) with FIXTURE executors: for A1, the public lesson
 * the keyless factory generated for GO-G04-P1-MATH-U1 (primary-math.2-draft.1, under its own sealed blueprint); for A2-A9,
 * sample multiplication sums built from numbers (sampleItems) and teacher documents. The package runs through
 * runPackageV2, which issues the evidence: a fixture BLIND SOLVER (it answers from the learner projection only, using its
 * own answer table keyed by prompt text, never a spec) and a fixture RUBRIC REVIEWER. Fixture executors stand in for
 * model calls (contract §8 target 3); nothing here is approved content, and no lib/app code imports it.
 */
import { sealDefinition, sealForm, sealItem } from "@/lib/assessment/v2/hash";
import type { AssessmentItemV2, ProtectedScoringSpec, ScoringKey } from "@/lib/assessment/v2/types";
import type { UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { RUBRIC_REVIEW_CHECKS, runPackageV2, type PackageRunInput, type RubricReviewInput, type RubricVerdict } from "@/lib/content-factory/v2/packageCheck";
import type { FactoryArtifact, FactoryExecutors, ResourceDraft } from "@/lib/content-factory/v2/types";
import type { FactoryRole } from "@/lib/content-factory/v2/blueprint";
import type { LearnerResponse } from "@/lib/assessment/v2/itemTypes";
import { readFileSync } from "node:fs";
import { parseBlueprint } from "@/lib/content-factory/v2/blueprint";
import { sampleClaim, sampleProduct, sampleSelect } from "./sampleItems";

type Task = UnitBlueprint["assessmentPlan"][number];
export type Authored = { prompt: string; context?: string | null; type: AssessmentItemV2["itemType"]; key: ScoringKey; maxPoints: number;
  options?: { optionId: string; text: string }[]; explanation: string; optionFeedback?: { optionId: string; text: string }[];
  /** Governed drafts: the item is a planned detector for this governed signal (mapped to the existing misconceptionSignals field). */
  misconceptionDetection?: { signalId?: string; misconceptionId?: string; representation: string }; modelAnswer?: string; demand?: AssessmentItemV2["cognitiveDemand"];
};

const G4_DRAFT = "curriculum/factory-v4/drafts/4.0.0-schoolday-primary-math.2-draft.1/g4-math-three-digit-products";
/** The committed (sealed) G4 Math U1 lesson-only blueprint: the base a v2 plan is completed from. */
export const g4Base = (): UnitBlueprint => parseBlueprint(JSON.parse(readFileSync(`${G4_DRAFT}/blueprint.json`, "utf8")));
const g4LessonArtifact = (): FactoryArtifact => JSON.parse(readFileSync(`${G4_DRAFT}/factory-artifact.json`, "utf8"));

/** Sample three-digit sums, by task name. */
const AUTHORED: Record<string, Authored[]> = {
  independent: [sampleProduct(213, 3), sampleProduct(142, 4), sampleProduct(125, 3), sampleProduct(308, 2), sampleProduct(216, 4)],
  selected: [
    sampleSelect("which sum splits 324 into hundreds, tens and ones?", ["300 + 20 + 4", "3 + 2 + 4", "30 + 20 + 4", "300 + 2 + 4"], "324 has 3 hundreds, 2 tens and 4 ones: 300 + 20 + 4."),
    sampleSelect("what is 205 × 3?", ["615", "65", "6,015", "605"], "200 × 3 = 600, 5 × 3 = 15. 600 + 15 = 615."),
    sampleSelect("24 ones are the same as which of these?", ["2 tens and 4 ones", "4 tens and 2 ones", "24 tens", "2 hundreds and 4 ones"], "20 ones make 2 tens, and 4 ones are left."),
  ],
  produced: [sampleProduct(231, 3), sampleProduct(417, 2), sampleProduct(129, 5)],
  homeworkProduced: [sampleProduct(312, 3), sampleProduct(240, 4), sampleProduct(175, 3)],
  reasoning: [sampleClaim(306, 4, "equals 144", "The zero in 306 holds the tens place, so 306 is 300 + 6; reading it as 36 gives 144.")],
  "delayed-1": [sampleProduct(234, 3)],
  "delayed-2": [sampleSelect("which sum equals 405 × 2?", ["400 × 2 + 5 × 2", "40 × 2 + 5 × 2", "4 × 2 + 5 × 2", "400 × 2 + 50 × 2"], "405 is 400 + 5, so both parts are multiplied by 2: 800 + 10 = 810.")],
  "new-context": [sampleClaim(128, 6, "is less than 700", "768 is more than 700.")],
  optional: [sampleProduct(987, 9)],
};

const purposeOf = (kind: string) => ({ QUIZ: "FORMATIVE", CLASSWORK: "FORMATIVE", HOMEWORK: "FORMATIVE", EXTENSION: "FORMATIVE", RETENTION: "RETENTION", TRANSFER: "TRANSFER" } as const)[kind as "QUIZ"];
const authoredFor = (task: Task, options: FixtureOptions = {}) => options.authored ? options.authored[task.id] : AUTHORED[task.resourceId.endsWith("-homework") && task.id.endsWith("-produced") ? "homeworkProduced" : task.id.slice(task.resourceId.length + 1)];
const provenance = { authors: [{ kind: "AI" as const, id: "fixture:assessment-designer" }], sourceRef: "__tests__/fixtures/factory/contractCompletePackage.ts", curriculumSourceRefs: [] };
const empty = { context: null, resourceIds: [], options: [], orderingElements: [], matchingLeft: [], matchingRight: [], expectedUnit: null, learnerVisibleCriteria: [] };

export type FixtureOptions = {
  /** Governed-order runs (B1/B3): authored items keyed by the order's exact task id, replacing the multiplication table. */
  authored?: Record<string, Authored[]>;
  /** Governed-order runs: the authored lesson candidate the mock lesson author returns. */
  lessonCandidate?: unknown;
  /** Governed-order runs: authored DOCUMENT payloads keyed by the plan's resource id (teacher guide, answer key, rubric). */
  documents?: Record<string, unknown>;
  teacherGuideExtra?: string;
  runId?: string;
  /** Change an assessment's items/specs before it is sealed (attempt 1, 2, ...). Content edits go through the executor. */
  editAssessment?: (kind: string, items: AssessmentItemV2[], specs: ProtectedScoringSpec[], attempt: number) => { items: AssessmentItemV2[]; specs: ProtectedScoringSpec[] };
  editDocument?: (kind: string, sections: { heading: string; text: string }[]) => { heading: string; text: string }[];
  solve?: (prompt: string, answer: LearnerResponse | undefined) => LearnerResponse | undefined;
  review?: (itemId: string, verdict: RubricVerdict) => RubricVerdict;
  /** Atlas P2-2/P2-3 probes: return the reviewer's raw output (malformed or adversarial evidence). */
  reviewRaw?: (reviewInput: RubricReviewInput) => unknown;
  actors?: Partial<Record<FactoryRole | "SOLVER" | "RUBRIC_REVIEWER", string | null>>;
  maxAttempts?: number;
  draftPolicies?: PackageRunInput["draftPolicies"];
};

function assessmentDraft(blueprint: UnitBlueprint, resource: UnitBlueprint["resources"][number], options: FixtureOptions = {}, attempt = 1): ResourceDraft {
  let items: AssessmentItemV2[] = [], specs: ProtectedScoringSpec[] = [];
  const independent = ["RETENTION", "TRANSFER"].includes(resource.kind);
  for (const task of blueprint.assessmentPlan.filter((t) => t.resourceId === resource.id)) {
    const authored = authoredFor(task, options);
    if (!authored || authored.length !== task.itemIds.length) throw new Error(`fixture_items_missing:${task.id}`);
    task.itemIds.forEach((itemId, i) => {
      const a = authored[i];
      const detectorId = a.misconceptionDetection?.signalId ?? a.misconceptionDetection?.misconceptionId;
      const detects = detectorId ? blueprint.misconceptions.find((m) => m.id === detectorId) : undefined;
      if (detectorId && !detects) throw new Error(`fixture_misconception_not_in_blueprint:${detectorId}`);
      const signals = detects ? [{ misconceptionId: detects.id, responsePattern: detects.responsePattern }] : [];
      const spec: ProtectedScoringSpec = { schemaVersion: "assessment.v2", itemId, itemVersion: "1.0.0", scoringVersion: "1.0.0", maxPoints: a.maxPoints, key: a.key,
        explanation: a.explanation, misconceptionSignals: signals, moderationNotes: a.modelAnswer ? ["Score each criterion separately; accept any correct method."] : [],
        ...(a.modelAnswer ? { modelAnswer: a.modelAnswer } : {}), ...(a.optionFeedback ? { optionFeedback: a.optionFeedback } : {}) };
      specs.push(spec);
      items.push(sealItem({ schemaVersion: "assessment.v2", itemId, version: "1.0.0", itemType: a.type, objectiveIds: [...task.objectiveIds], misconceptionIds: signals.map((x) => x.misconceptionId),
        ...(task.contextTags ? { contextTags: [...task.contextTags] } : {}),
        difficulty: 2, cognitiveDemand: a.demand ?? "APPLY", context: task.context === "NEW" ? "NEW" : "REHEARSED", hints: [],
        feedbackPolicy: { hints: "NONE", explanation: independent ? "AFTER_RELEASE_WINDOW" : "AFTER_RESPONSE", correctAnswer: independent ? "NEVER" : "AFTER_RESPONSE" },
        stimulus: { ...empty, prompt: a.prompt, context: a.context ?? null, options: a.options ?? [] }, provenance }, spec));
    });
  }
  if (options.editAssessment) {
    const edited = options.editAssessment(resource.kind, items, specs, attempt);
    specs = edited.specs;
    items = edited.items.map((item) => { const spec = specs.find((x) => x.itemId === item.itemId)!; const { itemHash: _h, scoringSpecHash: _s, ...rest } = item; return sealItem(rest, spec); });
  }
  const definition = sealDefinition({ schemaVersion: "assessment.v2", definitionId: `${resource.id}-definition`, version: "1.0.0", title: `Fixture ${resource.kind.toLowerCase()}`,
    purpose: purposeOf(resource.kind), grade: blueprint.grade, subject: blueprint.subject, objectiveIds: [...resource.objectiveIds], prerequisiteObjectiveIds: [],
    alignment: { releaseId: "fixture-unreleased", releaseIdentity: "fixture-unreleased", nationalObjectiveIds: [...resource.objectiveIds], extensionObjectiveIds: [] },
    timeLimitMinutes: null, permittedTools: [], permittedAccommodations: [], attemptPolicy: { maxAttempts: 1, cooldownMinutes: 0, reportedAttempt: "FIRST" }, provenance });
  const refs = items.map((item, i) => ({ itemId: item.itemId, itemVersion: item.version, itemHash: item.itemHash, points: specs[i].maxPoints }));
  const covered = resource.objectiveIds.filter((o) => items.some((item) => item.objectiveIds.includes(o)));
  const form = sealForm({ schemaVersion: "assessment.v2", formId: `${resource.id}-form`, version: "1.0.0",
    definition: { definitionId: definition.definitionId, version: definition.version, contentHash: definition.contentHash }, items: refs,
    delivery: { itemOrder: "FIXED", randomizationPolicyId: null, allowBacktracking: true, offlineDelivery: "CAPTURE_ONLY" },
    blueprint: { blueprintVersion: "1.0.0", totalPoints: refs.reduce((n, r) => n + r.points, 0), objectiveCoverage: covered.map((objectiveId) => ({ objectiveId, minItems: 1 })) } });
  return { id: resource.id, version: "1.0.0", payload: { kind: "ASSESSMENT", definition, form, items, specs } };
}

function documentDraft(blueprint: UnitBlueprint, resource: UnitBlueprint["resources"][number], options: FixtureOptions): ResourceDraft {
  if (options.documents) {
    const authored = options.documents[resource.id];
    if (!authored) throw new Error(`fixture_document_missing:${resource.id}`);
    return { id: resource.id, version: "1.0.0", payload: authored as ResourceDraft["payload"] };
  }
  const tasks = blueprint.assessmentPlan.filter((t) => t.itemIds.length > 0);
  const entries = tasks.flatMap((t) => (authoredFor(t, options) ?? []).map((a, i) => ({ itemId: t.itemIds[i], a })));
  const built = resource.kind === "ANSWER_KEY"
    ? entries.filter(({ a }) => a.key.kind !== "RUBRIC").map(({ itemId, a }) => ({ heading: itemId, text: `Answer: ${a.key.kind === "NUMERIC" ? a.key.key.value : a.options!.find((o) => a.key.kind === "SINGLE_SELECT" && o.optionId === a.key.correctOptionId)!.text}. ${a.explanation}` }))
    : resource.kind === "RUBRIC"
      ? entries.filter(({ a }) => a.key.kind === "RUBRIC").map(({ itemId, a }) => ({ heading: itemId, text: `Rubric: ${a.key.kind === "RUBRIC" ? a.key.rubric.criteria.map((c) => `${c.title} (${c.levels.map((l) => `${l.points}: ${l.descriptor}`).join(" ")})`).join(" ") : ""} Model answer: ${a.modelAnswer}` }))
      : [{ heading: "Marking guide", text: "Mark keyed items with the answer key. Mark the two written tasks with the rubric: score each criterion separately, then add. Ask for the method, not only the product." },
        { heading: "Misconception support", text: "Sample note: watch for a lost zero digit or a lost regrouped ten. Split the number into hundreds, tens and ones again before multiplying." },
        ...(options.teacherGuideExtra ? [{ heading: "Safety", text: options.teacherGuideExtra }] : [])];
  const sections = options.editDocument ? options.editDocument(resource.kind, built) : built;
  return { id: resource.id, version: "1.0.0", payload: { kind: "DOCUMENT", title: `Fixture ${resource.kind.toLowerCase().replace(/_/g, " ")}`, sections,
    textAlternative: "Text document; no images.", keyboardPath: "Read top to bottom.", offlineInstructions: "Print or read on paper.", references: [] } };
}

/** The fixture's drafts for one authoring role (step 4 mock providers serve exactly these). Never used by lib/app code. */
export function fixtureRoleDrafts(plan: UnitBlueprint, role: FactoryRole, options: FixtureOptions = {}, attempt = 1): ResourceDraft[] {
  const resources = plan.resources.filter((r) => r.role === role);
  if (role === "ASSESSMENT_DESIGNER") return resources.map((r) => assessmentDraft(plan, r, options, attempt));
  if (role === "PROJECT_PRACTICAL_DESIGNER") return resources.map((r) => documentDraft(plan, r, options));
  if (role === "LESSON_AUTHOR") { const lesson = g4LessonArtifact(); return [{ id: lesson.id, version: lesson.version, payload: lesson.payload }]; }
  return [];
}
/** The committed keyless G4 lesson candidate, as a lesson author model would return it. */
export const fixtureLessonCandidateJson = (options: FixtureOptions = {}) => { if (options.lessonCandidate !== undefined) return JSON.stringify(options.lessonCandidate); const lesson = g4LessonArtifact(); return JSON.stringify(lesson.payload.kind === "LESSON" ? lesson.payload.candidate : null); };
export const fixtureSolverAnswer = (prompt: string, options: FixtureOptions = {}) => options.authored ? solverTable(Object.values(options.authored).flat()).get(prompt) : SOLVER_TABLE.get(prompt);

const FAMILY_AGENT: Record<string, string> = { claude: "fixture-anthropic", gpt: "fixture-openai", grok: "fixture-grok", llama: "fixture-groq" };
const actor = (role: string, family: string | null) => ({ kind: "AI" as const, agentId: `${FAMILY_AGENT[family ?? ""] ?? "fixture-unknown"}:${role}`, modelFamily: family, sessionId: role });

/** The fixture blind solver's own answer table, keyed by the prompt text a learner sees. It never reads a spec. */
const solverTable = (authored: Authored[]): ReadonlyMap<string, LearnerResponse> => new Map(authored.flatMap((a): [string, LearnerResponse][] =>
  a.key.kind === "NUMERIC" ? [[a.prompt, { kind: "NUMERIC", value: String(a.key.key.value), unit: null }]]
    : a.key.kind === "SINGLE_SELECT" ? [[a.prompt, { kind: "SINGLE_SELECT", optionId: a.key.correctOptionId }]]
      : a.key.kind === "SHORT_CONSTRUCTED" && a.key.autoScore === "EXACT_NORMALIZED" ? [[a.prompt, { kind: "TEXT", text: a.key.acceptedAnswers[0] }]] : []));
const SOLVER_TABLE = solverTable(Object.values(AUTHORED).flat());

/** Runs the plan through runPackageV2 (the real keyless factory) with fixture executors, solver and reviewer. */
export async function contractCompletePackage(plan: UnitBlueprint, options: FixtureOptions = {}) {
  const noop: FactoryExecutors["CURRICULUM_ARCHITECT"] = async () => [];
  const lesson = g4LessonArtifact();
  const own = (role: FactoryRole, build: (r: UnitBlueprint["resources"][number], attempt: number) => ResourceDraft): FactoryExecutors[FactoryRole] =>
    async ({ blueprint, attempt }) => blueprint.resources.filter((r) => r.role === role).map((r) => build(r, attempt));
  const executors: FactoryExecutors = { CURRICULUM_ARCHITECT: noop, LEARNING_SCIENCE_DESIGNER: noop, MEDIA_ACCESSIBILITY: noop, INDEPENDENT_QUALITY_REVIEWER: noop, GOVERNANCE_RELEASE: noop,
    LESSON_AUTHOR: async () => [{ id: lesson.id, version: lesson.version, payload: lesson.payload }],
    ASSESSMENT_DESIGNER: own("ASSESSMENT_DESIGNER", (r, attempt) => assessmentDraft(plan, r, options, attempt)),
    PROJECT_PRACTICAL_DESIGNER: own("PROJECT_PRACTICAL_DESIGNER", (r) => documentDraft(plan, r, options)) };
  const familyOf = (who: string, fallback: string) => options.actors && who in options.actors ? options.actors[who as keyof typeof options.actors] ?? null : fallback;
  const actors = Object.fromEntries(["LESSON_AUTHOR", "ASSESSMENT_DESIGNER", "PROJECT_PRACTICAL_DESIGNER"].map((role) => [role, actor(role, familyOf(role, "claude"))]));
  const runId = options.runId ?? "fixture-run-0001";
  const input: PackageRunInput = { blueprint: plan, runId, executors, actors, maxAttempts: options.maxAttempts ?? 1, ...(options.draftPolicies ? { draftPolicies: options.draftPolicies } : {}),
    solver: { actor: actor("SOLVER", familyOf("SOLVER", "gpt")), solve: async (projection) => projection.items.flatMap((item) => {
      const prompt = item.prompt;
      const response = options.solve ? options.solve(prompt, SOLVER_TABLE.get(prompt)) : SOLVER_TABLE.get(prompt);
      return response ? [{ itemId: item.itemId, itemVersion: item.itemVersion, response }] : [];
    }) },
    rubricReviewer: { actor: actor("RUBRIC_REVIEWER", familyOf("RUBRIC_REVIEWER", "grok")), review: async (reviewInput) => {
      if (options.reviewRaw) return options.reviewRaw(reviewInput);
      const pass = Object.fromEntries(RUBRIC_REVIEW_CHECKS.map((c) => [c, "PASS" as const])) as RubricVerdict;
      return fixtureRubricReview(reviewInput, options.review ? options.review(reviewInput.item.itemId, pass) : pass);
    } } };
  const run = await runPackageV2(input);
  return { ...run, runId, artifacts: run.result.artifacts as FactoryArtifact[] };
}

/**
 * A complete, item-bound rubric review (prompt factory.v2.rubric-reviewer 1.1.0 output) built from the review input:
 * a reason per check, the model answer scored at the top level of every criterion, a constructed weak answer at the
 * lowest level, and a citation of the first taught excerpt. Test fixture only; `verdicts` sets each check's verdict.
 */
export function fixtureRubricReview(input: RubricReviewInput, verdicts: RubricVerdict) {
  const criteria = input.rubric.criteria;
  const at = (pick: (points: number[]) => number) => criteria.map((c) => ({ criterionId: c.criterionId, points: pick(c.levels.map((l) => l.points)) }));
  return {
    itemId: input.item.itemId, itemVersion: input.item.itemVersion,
    checks: Object.fromEntries(RUBRIC_REVIEW_CHECKS.map((c) => [c, { verdict: verdicts[c],
      reason: `Fixture review of ${c} for ${input.item.itemId}, from the rubric, the model answer and the taught excerpts.` }])),
    calibration: {
      modelAnswer: { criterionScores: at((p) => Math.max(...p)) },
      weakAnswer: { text: "Fixture weak answer: states a product with no method or reasoning shown.", criterionScores: at((p) => Math.min(...p)) },
    },
    taughtEvidence: input.taught.slice(0, 1).map((t) => ({ excerptId: t.excerptId, sha256: t.sha256 })),
  };
}
