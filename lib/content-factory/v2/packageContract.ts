/**
 * LiberiaLearn Package Contract v2 - plan-level validator (T1 implementation of the CoS-owned specification
 * artifacts/v4-coordination/COS-PACKAGE-CONTRACT-V2-20261110.md, founder-approved 2026-11-10).
 *
 * Layer A (common completeness, identical K-12) is fixed here; layer B (instructional design profile, grade band x
 * subject family) comes from the versioned profile registry below and is never hard-coded into the rules. This module
 * runs on the PLAN only, before the first provider call and before any allocation reservation (contract §2.2). It never
 * repairs, fills or downgrades a plan: every gap is a refusal. Every declared requirement field either has a rule here
 * or is refused as contract_requirement_unenforceable (founder decision 4; auditor P1-2). Content rules (finished
 * content, renderable, answerable, points, safety text) need generated content and become enforceable in checkPackage
 * (work order step 2); until then the declared fields that need them are refused.
 */
import { evaluateAssessmentBlueprint, type AssessmentEvidenceKind } from "@/lib/curriculum/excellence/assessmentBlueprint";
import { GRADE4_MATH_MISCONCEPTION_POLICY } from "@/lib/learning-state/misconceptionPolicy";
import { closesLesson, parseBlueprint, type UnitBlueprint } from "./blueprint";
import { deliveryPathFor, homeworkTasksOf } from "./deliveryPaths";
import { retentionPlanHash, createPlanResolver, type RetentionAnchor, type RetentionComponent, type RetentionPlan } from "@/lib/retention/planResolver";
import { MIN_DELAY_DAYS } from "@/lib/retention/schedulePolicy";

export const PACKAGE_CONTRACT_VERSION = "liberialearn-package-contract/2.0.0" as const;
export const COMPONENT_IDS = ["LESSON", "CLASSWORK", "QUIZ", "HOMEWORK", "RETENTION_REVIEW", "TRANSFER_TASK", "EXTENSION", "REASONING_TASK",
  "TEACHER_RESOURCES", "QUALITY_AND_PROVENANCE", "PREREQUISITE_DIAGNOSTIC"] as const;
export type ComponentId = (typeof COMPONENT_IDS)[number];
export type ComponentState = "PRESENT" | "MISSING" | "NOT_APPLICABLE" | "PRODUCED_AT_RUNTIME";

export type GradeBand = "K-2" | "3-5" | "6-8" | "9-12";
export type ProfileFamily = "MATH" | "LITERACY" | "SCIENCE" | "DEFAULT";
/** Minimum distinct items per component (auditor P1-1). DESIGN_PENDING_ATLAS: proposed by T1; CoS/Atlas own the values. */
export type ComponentItemMinimums = Readonly<{ CLASSWORK: number; QUIZ: number; HOMEWORK: number; RETENTION_PER_OBJECTIVE: number; TRANSFER: number; REASONING: number;
  /** Minimum blind-solved keyed items on QUIZ/HOMEWORK/RETENTION/SUMMATIVE when the spec declares none (audit P2-d). */
  KEYED_SOLVED: number }>;
export type ContentFloors = Readonly<{ ITEM_PROMPT: number; EXPLANATION: number; MODEL_ANSWER: number; DOCUMENT_SECTION: number }>;
export type InstructionalProfile = Readonly<{
  id: string;
  band: GradeBand;
  family: ProfileFamily;
  /** Maximum share of distinct mastery ITEMS that may be selected response (auditor P2-3). */
  selectedResponseCeiling: number;
  retentionMinDays: number;
  /** Evidence kinds that may realise A8 (rubric-scored reasoning / production). */
  reasoningKinds: readonly AssessmentEvidenceKind[];
  minItems: ComponentItemMinimums;
  /** Lesson time budgets the profile allows, by package mode. */
  durations: Readonly<Partial<Record<"TRADITIONAL_45" | "BLOCK_90", number>>>;
  /** AR-FINISHED-CONTENT minimum characters per learner/teacher text kind (checkPackageV2). DESIGN_PENDING_ATLAS. */
  contentFloors: ContentFloors;
  designStatus: "DESIGN_PENDING_ATLAS";
}>;

/**
 * Executable profiles in contract v2: only those the acceptance targets need (contract §3). Every other band x family is
 * specified in the contract and becomes executable as its specs arrive; until then a plan for it is refused.
 */
export const INSTRUCTIONAL_PROFILES: readonly InstructionalProfile[] = Object.freeze([
  Object.freeze({ id: "liberialearn-profile/3-5-math/2.0.0", band: "3-5" as const, family: "MATH" as const, selectedResponseCeiling: 0.6, retentionMinDays: 7,
    reasoningKinds: Object.freeze(["EXTENDED_REASONING"] as const),
    minItems: Object.freeze({ CLASSWORK: 3, QUIZ: 4, HOMEWORK: 3, RETENTION_PER_OBJECTIVE: 1, TRANSFER: 1, REASONING: 1, KEYED_SOLVED: 4 }),
    durations: Object.freeze({ TRADITIONAL_45: 45, BLOCK_90: 90 }),
    contentFloors: Object.freeze({ ITEM_PROMPT: 12, EXPLANATION: 20, MODEL_ANSWER: 40, DOCUMENT_SECTION: 30 }), designStatus: "DESIGN_PENDING_ATLAS" as const }),
  Object.freeze({ id: "liberialearn-profile/9-12-science/2.0.0", band: "9-12" as const, family: "SCIENCE" as const, selectedResponseCeiling: 0.5, retentionMinDays: 7,
    reasoningKinds: Object.freeze(["EXTENDED_REASONING"] as const),
    minItems: Object.freeze({ CLASSWORK: 5, QUIZ: 6, HOMEWORK: 4, RETENTION_PER_OBJECTIVE: 1, TRANSFER: 1, REASONING: 1, KEYED_SOLVED: 6 }),
    durations: Object.freeze({ TRADITIONAL_45: 45, BLOCK_90: 90 }),
    contentFloors: Object.freeze({ ITEM_PROMPT: 20, EXPLANATION: 30, MODEL_ANSWER: 80, DOCUMENT_SECTION: 40 }), designStatus: "DESIGN_PENDING_ATLAS" as const }),
]);

export const gradeBand = (grade: number): GradeBand => grade <= 2 ? "K-2" : grade <= 5 ? "3-5" : grade <= 8 ? "6-8" : "9-12";
export function profileFamily(subject: string): ProfileFamily {
  const key = subject.trim().toUpperCase();
  if (key === "MATH" || key === "MATHEMATICS") return "MATH";
  if (key === "ENGLISH" || key === "LITERACY" || key === "LANGUAGE_ARTS") return "LITERACY";
  if (key === "SCIENCE") return "SCIENCE";
  return "DEFAULT";
}
export const profileFor = (grade: number, subject: string) =>
  INSTRUCTIONAL_PROFILES.find((p) => p.band === gradeBand(grade) && p.family === profileFamily(subject)) ?? null;

/** (kind, scoring) pairs the delivery runtime and GAM can execute (AR-EXECUTION-PATH). Anything else is refused, never converted. */
const SUPPORTED_PATHS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  SELECTED_RESPONSE: ["KEYED"], SHORT_CONSTRUCTED_RESPONSE: ["KEYED", "ANALYTIC_RUBRIC"], EXTENDED_REASONING: ["ANALYTIC_RUBRIC"],
  ORIGINAL_WRITING: ["ANALYTIC_RUBRIC"], PERFORMANCE_TASK: ["ANALYTIC_RUBRIC"], PREREQUISITE_DIAGNOSTIC: ["KEYED"],
  DELAYED_RETRIEVAL: ["KEYED", "ANALYTIC_RUBRIC"], TRANSFER_TASK: ["KEYED", "ANALYTIC_RUBRIC"], EXTENSION: ["KEYED", "ANALYTIC_RUBRIC", "NOT_SCORED"],
});
/** Spec integration requirements this validator can evaluate. Any other declared requirement is unenforceable -> refusal. */
const ENFORCEABLE_INTEGRATIONS: readonly string[] = Object.freeze([]);
/**
 * Governed misconception signal ids BY PROFILE (A9; re-audit P2-7): a signal governed for one release never satisfies
 * another profile. This branch carries the G4 Math policy only; the G9 Science policy (feat/slm-g9, unpublished) is
 * added under its profile when the branches compose. Until then every G9 Science misconception entry is refused.
 */
const GOVERNED_SIGNALS_BY_PROFILE: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  "liberialearn-profile/3-5-math/2.0.0": new Set(GRADE4_MATH_MISCONCEPTION_POLICY.definitions.map((d) => d.id)),
  "liberialearn-profile/9-12-science/2.0.0": new Set<string>(),
});

/** A DRAFT / UNREVIEWED signal policy, accepted only when passed explicitly (keyless proofs); never makes a package live-eligible. */
export type DraftSignalPolicy = Readonly<{ id: string; status: "DRAFT"; profileId: string; definitions: readonly Readonly<{ id: string }>[] }>;
/** The governed signal ids for a profile (empty for an unknown profile), plus the signals of draft policies passed explicitly for it. */
export const governedSignalsFor = (profileId: string | null, draftPolicies: readonly DraftSignalPolicy[] = []): ReadonlySet<string> => {
  const base = (profileId && GOVERNED_SIGNALS_BY_PROFILE[profileId]) ?? new Set<string>();
  const drafts = draftPolicies.filter((p) => p.status === "DRAFT" && p.profileId === profileId).flatMap((p) => p.definitions.map((d) => d.id));
  return drafts.length ? new Set([...base, ...drafts]) : base;
};
/**
 * Pre-check refusals for declared fields that need generated content. checkPackageV2 enforces these on the package
 * itself and drops the pre-check placeholder. Until the paid path runs checkPackageV2 (work order step 3) the pre-check
 * keeps refusing them, so no plan reaches a paid call with an unchecked requirement.
 */
export const POST_CHECK_ENFORCED = Object.freeze([/^contract_requirement_unenforceable:maxPoints:/, /^contract_requirement_unenforceable:safety_content$/,
  /^contract_requirement_unenforceable:secondMarker_item_flag:/]);

export type PlanValidation = Readonly<{
  contractVersion: typeof PACKAGE_CONTRACT_VERSION;
  profileId: string | null;
  /** Valid for KEYLESS generation only. Live eligibility is isLiveEligible (which adds deliveryPending). */
  valid: boolean;
  problems: readonly string[];
  components: Readonly<Record<ComponentId, ComponentState>>;
  /** Timed components that need the D-RET scheduler (contract §2.1a). Non-empty -> never live-eligible. */
  deliveryPending: readonly string[];
}>;

type Task = UnitBlueprint["assessmentPlan"][number];

export function validatePackagePlan(input: UnitBlueprint): PlanValidation {
  const blueprint = parseBlueprint(input);
  const problems: string[] = [];
  const profile = profileFor(blueprint.grade, blueprint.subject);
  if (!profile) problems.push(`profile_missing:${gradeBand(blueprint.grade)}:${profileFamily(blueprint.subject)}`);

  const resourcesOf = (kind: string) => blueprint.resources.filter((r) => r.kind === kind);
  const tasksOn = (kinds: readonly string[]) => { const ids = new Set(blueprint.resources.filter((r) => kinds.includes(r.kind)).map((r) => r.id));
    return blueprint.assessmentPlan.filter((t) => ids.has(t.resourceId)); };
  const objectiveIds = blueprint.objectives.filter((o) => o.scope === "REQUIRED").map((o) => o.id);
  if (!objectiveIds.length) problems.push("no_required_objectives"); // auditor P2-2
  const covers = (tasks: readonly Task[], id: string) => tasks.some((t) => t.objectiveIds.includes(id) && t.itemIds.length > 0);
  const independent = (t: Task) => t.scaffold === "NONE";
  const distinctItems = (tasks: readonly Task[]) => new Set(tasks.flatMap((t) => t.itemIds)).size;

  // Every task carries at least one item (auditor P1-1; re-audit P2-5 includes the optional extension). Only an unscored
  // in-lesson check (the lesson's own interaction) may plan no separate item.
  for (const t of blueprint.assessmentPlan) {
    const exempt = t.scoring === "NOT_SCORED" && t.timing === "IN_LESSON" && t.kind !== "EXTENSION";
    if (t.itemIds.length === 0 && !exempt) problems.push(`task_without_items:${t.id}`);
  }
  // An item id belongs to one task; a DELAYED_RETRIEVAL re-ask of an earlier item is the only allowed reuse, counted once (P2-4).
  const owner = new Map<string, Task>();
  for (const t of blueprint.assessmentPlan) for (const itemId of t.itemIds) {
    const first = owner.get(itemId);
    if (!first) { owner.set(itemId, t); continue; }
    if (!(t.kind === "DELAYED_RETRIEVAL" && first.kind !== "DELAYED_RETRIEVAL")) problems.push(`item_id_reused:${itemId}`);
  }

  // Required task families (Curriculum Excellence blueprint gaps), evaluated as today.
  for (const gap of evaluateAssessmentBlueprint({ subject: blueprint.subject, objectiveIds, prerequisiteCount: blueprint.prerequisites.length, tasks: blueprint.assessmentPlan }).blockingGaps)
    problems.push(`excellence:${gap}`);

  // AR-COMPONENTS (A1-A11), with the profile's minimum distinct items per component (P1-1).
  const components = {} as Record<ComponentId, ComponentState>;
  const present = (id: ComponentId, ok: boolean) => { components[id] = ok ? "PRESENT" : "MISSING"; if (!ok) problems.push(`component_missing:${id}`); };
  const atLeast = (component: string, tasks: readonly Task[], minimum: number) => { const n = distinctItems(tasks); if (n < minimum) problems.push(`component_items_below_profile:${component}:${n}<${minimum}`); };
  const lessons = resourcesOf("LESSON");
  present("LESSON", lessons.length === 1 && lessons[0].role === "LESSON_AUTHOR");
  const classwork = tasksOn(["CLASSWORK"]);
  present("CLASSWORK", resourcesOf("CLASSWORK").length > 0 && classwork.some((t) => independent(t) && t.itemIds.length > 0));
  const quiz = tasksOn(["QUIZ"]).filter((t) => independent(t) && closesLesson(t));
  present("QUIZ", resourcesOf("QUIZ").length > 0 && objectiveIds.length > 0 && objectiveIds.every((id) => covers(quiz, id)));
  const homework = tasksOn(["HOMEWORK"]);
  present("HOMEWORK", resourcesOf("HOMEWORK").length > 0 && homework.some((t) => t.itemIds.length > 0));
  const minDays = profile?.retentionMinDays ?? 7;
  const retention = tasksOn(["RETENTION"]).filter((t) => t.kind === "DELAYED_RETRIEVAL" && t.timing === "DELAYED" && (t.delayDays ?? 0) >= minDays && independent(t));
  // Each objective needs its own retention items: one item counts for at most one objective (re-audit P2-6).
  const retentionPerObjective = assignRetentionItems(retention, objectiveIds, profile?.minItems.RETENTION_PER_OBJECTIVE ?? 1);
  present("RETENTION_REVIEW", resourcesOf("RETENTION").length > 0 && objectiveIds.length > 0 && objectiveIds.every((id) => (retentionPerObjective.get(id) ?? 0) > 0));
  const transfer = tasksOn(["TRANSFER"]).filter((t) => t.kind === "TRANSFER_TASK" && t.context === "NEW" && independent(t));
  present("TRANSFER_TASK", resourcesOf("TRANSFER").length > 0 && transfer.some((t) => t.itemIds.length > 0));
  present("EXTENSION", resourcesOf("EXTENSION").length > 0 && tasksOn(["EXTENSION"]).some((t) => t.kind === "EXTENSION" && t.optional === true && t.itemIds.length > 0));
  const reasoningKinds: readonly string[] = profile?.reasoningKinds ?? ["EXTENDED_REASONING"];
  const reasoning = blueprint.assessmentPlan.filter((t) => reasoningKinds.includes(t.kind) && t.scoring === "ANALYTIC_RUBRIC" && independent(t) && !t.optional);
  present("REASONING_TASK", reasoning.some((t) => t.itemIds.length > 0));
  if (profile) {
    const m = profile.minItems;
    atLeast("CLASSWORK", classwork, m.CLASSWORK); atLeast("QUIZ", quiz, m.QUIZ); atLeast("HOMEWORK", homework, m.HOMEWORK);
    for (const id of objectiveIds) { const n = retentionPerObjective.get(id) ?? 0;
      if (n < m.RETENTION_PER_OBJECTIVE) problems.push(`component_items_below_profile:RETENTION:${id}:${n}<${m.RETENTION_PER_OBJECTIVE}`); }
    atLeast("TRANSFER", transfer, m.TRANSFER); atLeast("REASONING", reasoning, m.REASONING);
  }
  const keyedTasks = blueprint.assessmentPlan.filter((t) => t.scoring === "KEYED"), rubricTasks = blueprint.assessmentPlan.filter((t) => t.scoring === "ANALYTIC_RUBRIC");
  const reviewerOnly = (kind: string) => resourcesOf(kind).length > 0 && resourcesOf(kind).every((r) => r.audience === "REVIEWER_ONLY");
  present("TEACHER_RESOURCES", reviewerOnly("TEACHER_GUIDE") && (!keyedTasks.length || reviewerOnly("ANSWER_KEY")) && (!rubricTasks.length || reviewerOnly("RUBRIC")));
  components.QUALITY_AND_PROVENANCE = "PRODUCED_AT_RUNTIME"; // receipts, solver/rubric review, checkPackage report, replay hash
  if (!blueprint.prerequisites.length) components.PREREQUISITE_DIAGNOSTIC = "NOT_APPLICABLE";
  else present("PREREQUISITE_DIAGNOSTIC", blueprint.prerequisites.every((_p, index) => blueprint.assessmentPlan.some((t) =>
    t.kind === "PREREQUISITE_DIAGNOSTIC" && t.prerequisiteIndex === index && !!t.fallbackRoute && t.itemIds.length > 0)));

  // AR-OBJECTIVE-COVERAGE: every objective taught in A1, practised in A2 or A4; every objective bound to a pinned source.
  for (const id of objectiveIds) {
    if (!lessons.some((r) => r.objectiveIds.includes(id))) problems.push(`objective_not_taught:${id}`);
    if (!covers(tasksOn(["CLASSWORK", "HOMEWORK"]), id)) problems.push(`objective_not_practised:${id}`);
  }
  for (const o of blueprint.objectives) if (!blueprint.sources.some((s) => s.id === o.sourceId && /^[a-f0-9]{64}$/.test(s.sha256))) problems.push(`objective_source_unpinned:${o.id}`);

  // Profile: selected-response ceiling over distinct mastery ITEMS, not tasks (P2-3).
  if (profile) {
    const mastery = blueprint.assessmentPlan.filter((t) => !t.optional && t.kind !== "PREREQUISITE_DIAGNOSTIC" && independent(t) && (closesLesson(t) || t.timing === "DELAYED"));
    const all = distinctItems(mastery), selected = distinctItems(mastery.filter((t) => t.kind === "SELECTED_RESPONSE"));
    if (all && selected / all > profile.selectedResponseCeiling) problems.push(`profile_selected_share_exceeded:${selected}/${all}>${profile.selectedResponseCeiling}`);
  }

  // A6 context novelty (CoS ruling 3): A1-A4 and transfer tasks are tagged; a transfer task needs a tag no A1-A4 task uses.
  const familiarKinds = ["LESSON", "CLASSWORK", "QUIZ", "HOMEWORK"];
  const kindOfTask = (t: Task) => blueprint.resources.find((r) => r.id === t.resourceId)?.kind ?? "";
  const familiar = new Set<string>();
  for (const t of blueprint.assessmentPlan) {
    const kind = kindOfTask(t);
    if (!familiarKinds.includes(kind) && kind !== "TRANSFER") continue;
    if (!t.contextTags?.length) { problems.push(`context_tags_missing:${t.id}`); continue; }
    if (familiarKinds.includes(kind)) t.contextTags.forEach((tag) => familiar.add(tag));
  }
  for (const t of blueprint.assessmentPlan) if (kindOfTask(t) === "TRANSFER" && t.contextTags?.length && t.contextTags.every((tag) => familiar.has(tag))) problems.push(`transfer_context_not_new:${t.id}`);

  // AR-EXECUTION-PATH. Unscored in-lesson checks are the lesson's own formative interactions (delivered inside the lesson scene).
  for (const t of blueprint.assessmentPlan) if (!(t.scoring === "NOT_SCORED" && t.timing === "IN_LESSON") && !(SUPPORTED_PATHS[t.kind] ?? []).includes(t.scoring))
    problems.push(`execution_path_unsupported:${t.id}:${t.kind}/${t.scoring}`);
  for (const r of blueprint.resources) if (r.role === "INDEPENDENT_QUALITY_REVIEWER" || r.role === "GOVERNANCE_RELEASE") problems.push(`execution_review_role_authors:${r.id}`);
  // Contract v2 step 5 + D-RET option A (T1 12-13): EVERY task must resolve to one implemented delivery path (deliveryPaths.ts):
  // the lesson, the next-school-day follow-up, optional enrichment, or the D-RET scheduler. Anything else is pending.
  const isHomework = homeworkTasksOf(blueprint);
  const deliveryPending = blueprint.assessmentPlan.filter((t) => deliveryPathFor(t, blueprint.packageRequirements?.orderV11, dretComponentFor, isHomework) === null).map((t) => `D-RET:${t.id}`);

  // Declared package requirements: every field has a rule below or is refused as unenforceable (P1-2).
  const required = blueprint.packageRequirements;
  if (required) {
    // sourceSpec (pinned in sources), generationState, demoOnly, humanApproved, standardsStatus: fixed by the blueprint schema.
    if (required.mode === "EXAM") problems.push("contract_variant_unsupported:EXAM");
    else {
      const budget = profile?.durations[required.mode];
      if (budget === undefined || required.durationMinutes !== budget) problems.push(`duration_not_in_profile:${required.mode}:${required.durationMinutes}`);
      if (!required.phases.length || required.phases.reduce((n, p) => n + p.minutes, 0) !== required.durationMinutes) problems.push("phases_do_not_fill_duration");
    }
    // Governed order 1.1.0: a safety control without a registered enforcer blocks the plan; windows must cover the tasks.
    const v11 = required.orderV11;
    if (v11) {
      // LIVE-only gate (like timed delivery): keyless runs need no enforcer, a live run needs every one registered.
      for (const c of v11.safetyControls) if (c.enforcement !== "ENFORCED") deliveryPending.push(`SAFETY:${c.id}`);
      if (v11.safetyControls.length && (!resourcesOf("TEACHER_GUIDE").length || !lessons.length)) problems.push("safety_without_lesson_and_teacher_guide");
      for (const t of blueprint.assessmentPlan) if (!Object.hasOwn(v11.evidenceWindows, t.id)) problems.push(`evidence_window_unbound:${t.id}`);
      for (const a of required.assessments) if (a.rubricRequired && !Object.hasOwn(v11.markingAuthority, a.id)) problems.push(`marking_authority_missing:${a.id}`);
    }
    for (const a of required.assessments) {
      const tasks = blueprint.assessmentPlan.filter((t) => t.resourceId === a.resourceId);
      if (!tasks.length) { problems.push(`requirement_task_missing:${a.id}`); continue; }
      if (a.rubricRequired && !tasks.some((t) => t.scoring === "ANALYTIC_RUBRIC")) problems.push(`requirement_rubric_task_missing:${a.id}`);
      if (a.keyRequired && !tasks.some((t) => t.scoring === "KEYED")) problems.push(`requirement_keyed_task_missing:${a.id}`);
      if (a.secondMarkerRequired) {
        if (!tasks.some((t) => t.scoring === "ANALYTIC_RUBRIC")) problems.push(`requirement_second_marker_without_rubric_task:${a.id}`);
        // AR-SECOND-MARKER needs a per-item qualified-human flag that the assessment item schema cannot carry yet.
        problems.push(`contract_requirement_unenforceable:secondMarker_item_flag:${a.id}`);
      }
      if (a.tolerancePoints !== undefined && !a.secondMarkerRequired) problems.push(`requirement_tolerance_without_second_marker:${a.id}`);
      if (a.teacherObservationOnly && (a.onlineScoring || tasks.some((t) => t.scoring !== "ANALYTIC_RUBRIC"))) problems.push(`requirement_observation_must_be_human_rubric:${a.id}`);
      if (!a.onlineScoring && !a.teacherObservationOnly) problems.push(`contract_requirement_unenforceable:offline_scoring:${a.id}`);
      if (a.maxPoints !== undefined) problems.push(`contract_requirement_unenforceable:maxPoints:${a.id}`); // needs the generated form points (step 2)
      const items = distinctItems(tasks);
      if (items < a.items) problems.push(`requirement_item_count_below_declared:${a.id}:${items}<${a.items}`);
    }
    const keyedOnCore = distinctItems(tasksOn(["QUIZ", "HOMEWORK", "RETENTION", "SUMMATIVE"]).filter((t) => t.scoring === "KEYED"));
    if (keyedOnCore < required.answerValidation.keyedItemsMin) problems.push(`keyed_items_below_min:${keyedOnCore}<${required.answerValidation.keyedItemsMin}`);
    // solverFamilyMustDifferFromAuthor (literal true): enforced at runtime by assertIndependentRouting in createModelExecutors.
    if (required.safety.length) {
      if (!resourcesOf("TEACHER_GUIDE").length || !lessons.length) problems.push("safety_without_lesson_and_teacher_guide");
      problems.push("contract_requirement_unenforceable:safety_content"); // the text must appear in generated content (step 2)
    }
    const governed = governedSignalsFor(profile?.id ?? null);
    for (const m of required.misconceptions) if (!governed.has(m)) problems.push(`misconception_ungoverned:${m.slice(0, 80)}`);
    for (const key of Object.keys(required.integrationRequirements))
      if (!ENFORCEABLE_INTEGRATIONS.includes(key)) problems.push(`contract_requirement_unenforceable:integration:${key}`);
  }

  return Object.freeze({ contractVersion: PACKAGE_CONTRACT_VERSION, profileId: profile?.id ?? null, valid: problems.length === 0,
    problems: Object.freeze([...new Set(problems)]), components: Object.freeze(components), deliveryPending: Object.freeze(deliveryPending) });
}

/**
 * Retention items per objective under a one-item-one-objective matching (maximum bipartite matching, each objective
 * needing `perObjective` slots). An item on a task covering several objectives is assigned to one of them only.
 */
function assignRetentionItems(tasks: readonly Task[], objectiveIds: readonly string[], perObjective: number): Map<string, number> {
  const itemObjectives = new Map<string, Set<string>>();
  for (const t of tasks) for (const itemId of t.itemIds) for (const o of t.objectiveIds) if (objectiveIds.includes(o))
    (itemObjectives.get(itemId) ?? itemObjectives.set(itemId, new Set()).get(itemId)!).add(o);
  const slots = objectiveIds.flatMap((o) => Array.from({ length: Math.max(1, perObjective) }, () => o));
  const slotOfItem = new Map<string, number>(), itemOfSlot = new Map<number, string>();
  const augment = (slot: number, seen: Set<string>): boolean => {
    for (const [itemId, objectives] of itemObjectives) {
      if (!objectives.has(slots[slot]) || seen.has(itemId)) continue;
      seen.add(itemId);
      const taken = slotOfItem.get(itemId);
      if (taken === undefined || augment(taken, seen)) { slotOfItem.set(itemId, slot); itemOfSlot.set(slot, itemId); return true; }
    }
    return false;
  };
  slots.forEach((_o, slot) => augment(slot, new Set()));
  const counts = new Map<string, number>();
  for (const [slot] of itemOfSlot) counts.set(slots[slot], (counts.get(slots[slot]) ?? 0) + 1);
  return counts;
}

/** Plan problems that refuse a run before any call: everything except declared fields only the post-check can evaluate. */
export const blockingPlanProblems = (plan: PlanValidation): readonly string[] => plan.problems.filter((p) => !POST_CHECK_ENFORCED.some((rule) => rule.test(p)));

/**
 * The single live-eligibility decision (auditor P2-1; CoS step 3e): no blocking plan problem, a checkPackageV2 PASS for
 * the generated package, and no timed component waiting on the D-RET scheduler. Without a PASS it is never true.
 */
export const isLiveEligible = (plan: PlanValidation, check: Readonly<{ status: "PASS" | "REVISION_REQUIRED"; draftPolicies?: readonly string[] }> | null): boolean =>
  isPlanLiveEligible(plan) && check?.status === "PASS" && (check.draftPolicies ?? []).length === 0;

/**
 * The plan half of isLiveEligible, decidable BEFORE any model call (factory live entry, CoS 12-03): no blocking plan problem
 * and no timed component waiting on the D-RET scheduler. A live run must pass this before its first author call and
 * isLiveEligible (with the generated package's checkPackageV2 PASS) after it.
 */
export function isPlanLiveEligible(plan: PlanValidation): boolean {
  return blockingPlanProblems(plan).length === 0 && plan.deliveryPending.length === 0;
}

/**
 * Contract v2 step 5 (owner ruling B1, 12-03): the binding to the D-RET scheduler composed from Atlas R3 7cd93da8.
 * The pinned sources are the scheduler plan contract and delay policy; a change to either needs a reviewed re-pin
 * (guarded by __tests__/factory-dret-step5.red.test.ts). LF-normalised sha256.
 */
export const DRET_BOUND_SOURCES: Readonly<Record<string, string>> = Object.freeze({
  // RE-PIN PENDING ATLAS (T1 12-07, CoS B3): + optional plan anchor (QUIZ_PART_A_ATTEMPT) in the hash and validation.
  // Was 9760c1a7... (Atlas R3 7cd93da8). Plans without an anchor keep their hashes byte-for-byte.
  "lib/retention/planResolver.ts": "039ce69c1d8149d2b7cc4e95af2409b4294c179a6817d36f59ecef8722995045",
  "lib/retention/schedulePolicy.ts": "3b4de43aeea8e2f75b468b557895de67abe25d5fdcc95f5085632fadd1930d56",
});

const DRET_COMPONENT_BY_KIND: Readonly<Record<string, RetentionComponent>> = Object.freeze({
  DELAYED_RETRIEVAL: "RETENTION_REVIEW", TRANSFER_TASK: "TRANSFER_TASK", EXTENSION: "EXTENSION", HOMEWORK: "HOMEWORK",
});

/**
 * The D-RET component that delivers this task, or null when the scheduler cannot (it stays delivery-pending).
 * Only DELAYED tasks with a delay the scheduler policy accepts are scheduler work; END_OF_LESSON transfer/extension are not.
 * An extension must stay optional (D-RET refuses a required extension). Unknown kinds fail closed.
 */
export function dretComponentFor(t: Pick<Task, "kind" | "timing" | "delayDays" | "optional">): RetentionComponent | null {
  if (t.timing !== "DELAYED" || !Number.isInteger(t.delayDays) || (t.delayDays ?? 0) < MIN_DELAY_DAYS) return null;
  const component = DRET_COMPONENT_BY_KIND[t.kind] ?? null;
  if (component === "EXTENSION" && t.optional !== true) return null;
  return component;
}

/**
 * Step 5b: the exact D-RET plan for an authored package, one task per (bound task, objective), hash-pinned and validated by
 * createPlanResolver exactly as a production entry would be. CANDIDATE only: adding it to PRODUCTION_RETENTION_PLANS is the
 * owner admission step (a reviewed, hash-pinned change), never done here.
 */
export function retentionPlanCandidate(blueprint: Pick<UnitBlueprint, "assessmentPlan">, id: { contentId: string; packageId: string; version: string },
  options: { anchor?: RetentionAnchor } = {}): RetentionPlan {
  const tasks = blueprint.assessmentPlan.flatMap((t) => {
    const component = dretComponentFor(t);
    return component === null ? [] : t.objectiveIds.map((objectiveId) => ({ taskId: t.id, objectiveId, component, required: component !== "EXTENSION", delayDays: t.delayDays as number }));
  });
  const body = { contentId: id.contentId, packageId: id.packageId, version: id.version, tasks, ...(options.anchor ? { anchor: options.anchor } : {}) };
  const plan: RetentionPlan = { ...body, packageHash: retentionPlanHash(body) };
  createPlanResolver([plan]);
  return plan;
}
