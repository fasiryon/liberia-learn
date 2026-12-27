/**
 * M1 C2b: section-level teacher guide (T2 D2 design, approved 12-14; owner D2). T1 owns the canonical plan, dispatch,
 * assembler and receipts; CoS owns the TEACHER_GUIDE C5 content checks, which run on `AssembledTeacherGuide`.
 *
 * Six generation units for ONE TEACHER_GUIDE resource: `teacher-support` (untimed; split at assembly into a preface,
 * printed first, and an appendix, printed last) and the order's timed phases, by exact id and minutes. No synthesis
 * call, no sixth classroom phase, no change to the order or its resources.
 *
 * The validator is unchanged: the trusted assembler renders the structured guide deterministically into the DOCUMENT
 * payload validateArtifact requires; the structured guide and the section receipts are kept as evidence.
 * Structural rules only here. Whether the teaching is real, correct and coherent in meaning is C5 (CoS) + AI panel + human.
 */
import { createHash } from "node:crypto";
import { z, ZodError } from "zod";
import { digest, type UnitBlueprint } from "./blueprint";
import { plainMath } from "./statements";
import { METHOD_ID, type LoadedOrderRules, type MethodCheck, type PhaseRole } from "./orderRules";

export const TEACHER_GUIDE_PLAN_VERSION = "teacher-guide-plan/1.0.0" as const;
export const TEACHER_GUIDE_VERSION = "teacher-guide/2.0.0" as const;
export const TEACHER_SUPPORT_ID = "teacher-support" as const;

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
/** Real sentences, not labels (never the only check; length is no correctness proxy). */
const sentence = z.string().trim().min(12).max(4000);
/** Answers may be one character ("3"): T2 requires valid one-digit answers to pass. */
const answer = z.string().trim().min(1).max(300);
const short = z.string().trim().min(2).max(300);
const pinSchema = z.strictObject({ id, version: z.string().regex(/^\d+\.\d+\.\d+$/), contentHash: sha });

// ---------------------------------------------------------------------------------------------------------------- plan

export type AdministrationDestination = "ANSWER_KEY" | "RUBRIC" | "PROTECTED_SPEC" | "NONE";
export type PlannedTask = {
  taskResourceId: string; scoring: "KEYED" | "ANALYTIC_RUBRIC" | "NOT_SCORED"; window: string; itemCount: number;
  /** T2 REVISE (2): the order's canonical delivery window (CORE_45, FOLLOW_UP_15, HOMEWORK, ...) and its minutes, if timed. */
  deliveryWindow: string | null; windowMinutes: number | null;
  /** Typed scoring reference (T2): quiz -> ANSWER_KEY, follow-up -> RUBRIC, extension -> NONE, others -> own protected spec. */
  protectedReference: { kind: Exclude<AdministrationDestination, "NONE">; resourceId: string } | null;
};
/** role and requirement come from the order's bound rules file (owner rule 5); null when the order has none. */
export type PlannedSection = { sectionId: string; order: number; minutes: number | null; what: string | null; role: PhaseRole | null; requirement: string | null };
export type TeacherGuidePlan = {
  contractVersion: typeof TEACHER_GUIDE_PLAN_VERSION;
  resourceId: string; blueprintHash: string; lessonPin: { id: string; version: string; contentHash: string };
  objectiveIds: string[]; misconceptionIds: string[]; totalMinutes: number;
  /** sha256 of the bound order rules (null when none): the plan digest proves which rules shaped it. */
  rulesSha256: string | null;
  /** Methods to demonstrate and practise (T2 REVISE 3), from the bound rules; empty when the order has none. */
  methods: { methodId: string; check: MethodCheck; summary: string }[];
  sections: PlannedSection[]; tasks: PlannedTask[]; planDigest: string;
};

/** The ONE canonical section plan, derived from the order before dispatch. Stable across retries of any section. */
export function teacherGuidePlan(blueprint: UnitBlueprint, resourceId: string, lessonPin: TeacherGuidePlan["lessonPin"], loaded: LoadedOrderRules | null = null): TeacherGuidePlan {
  const resource = blueprint.resources.find((r) => r.id === resourceId);
  if (!resource || resource.kind !== "TEACHER_GUIDE") throw new Error("teacher_guide_plan_resource_invalid");
  const phases = blueprint.packageRequirements?.phases;
  if (!phases?.length) throw new Error("teacher_guide_plan_phases_missing");
  const guideRules = loaded?.rules.teacherGuide;
  const v11 = blueprint.packageRequirements?.orderV11;
  const requirementFor = (sid: string) => guideRules?.sectionRequirements.sections[sid] ?? null;
  // Roles and requirements must name planned sections only (a stale rules file fails closed).
  if (guideRules) for (const sid of [...Object.keys(guideRules.phaseRoles), ...Object.keys(guideRules.sectionRequirements.sections)])
    if (sid !== TEACHER_SUPPORT_ID && !phases.some((p) => p.phase === sid)) throw new Error(`teacher_guide_plan_rules_unplanned_section:${sid}`);
  if (!resource.dependsOn.includes(lessonPin.id)) throw new Error("teacher_guide_plan_lesson_not_dependency");
  const kindOf = (rid: string) => blueprint.resources.find((r) => r.id === rid)?.kind;
  const coveredBy = (kind: string, task: string) => blueprint.resources.find((r) => r.kind === kind && r.dependsOn.includes(task))?.id;
  const taskIds = [...new Set(blueprint.assessmentPlan.map((t) => t.resourceId))].filter((rid) => kindOf(rid) !== "LESSON");
  const tasks: PlannedTask[] = taskIds.map((rid) => {
    const entries = blueprint.assessmentPlan.filter((t) => t.resourceId === rid);
    const scoring = entries[0].scoring;
    if (entries.some((t) => t.scoring !== scoring || t.timing !== entries[0].timing)) throw new Error(`teacher_guide_plan_task_mixed:${rid}`);
    const key = scoring === "KEYED" ? coveredBy("ANSWER_KEY", rid) : undefined;
    const rubric = scoring === "ANALYTIC_RUBRIC" ? coveredBy("RUBRIC", rid) : undefined;
    const protectedReference = scoring === "NOT_SCORED" ? null
      : key ? { kind: "ANSWER_KEY" as const, resourceId: key }
        : rubric ? { kind: "RUBRIC" as const, resourceId: rubric }
          : { kind: "PROTECTED_SPEC" as const, resourceId: rid };
    const windows = [...new Set(entries.map((t) => v11?.evidenceWindows[t.id] ?? null))];
    if (windows.length !== 1) throw new Error(`teacher_guide_plan_task_window_mixed:${rid}`);
    const deliveryWindow = windows[0];
    const windowMinutes = deliveryWindow ? v11?.deliveryWindows[deliveryWindow]?.minutes ?? null : null;
    return { taskResourceId: rid, scoring, window: entries[0].timing, itemCount: entries.reduce((n, t) => n + t.itemIds.length, 0), protectedReference,
      deliveryWindow, windowMinutes };
  });
  const body = {
    contractVersion: TEACHER_GUIDE_PLAN_VERSION, resourceId, blueprintHash: blueprint.contentHash, lessonPin: { ...lessonPin },
    objectiveIds: [...resource.objectiveIds], misconceptionIds: blueprint.misconceptions.map((m) => m.id),
    totalMinutes: phases.reduce((n, p) => n + p.minutes, 0),
    rulesSha256: loaded?.sha256 ?? null,
    methods: (guideRules?.methods?.required ?? []).map((m) => ({ methodId: m.methodId, check: m.check, summary: m.summary })),
    sections: [{ sectionId: TEACHER_SUPPORT_ID, order: 0, minutes: null, what: null, role: null, requirement: requirementFor(TEACHER_SUPPORT_ID) },
      ...phases.map((p, i) => ({ sectionId: p.phase, order: i + 1, minutes: p.minutes, what: p.what,
        role: guideRules?.phaseRoles[p.phase] ?? null, requirement: requirementFor(p.phase) }))],
    tasks,
  };
  return { ...body, planDigest: digest(TEACHER_GUIDE_PLAN_VERSION, body) };
}

/** Each unit's exact input: the plan digest, the lesson pin and its own id. A changed plan or lesson changes every input. */
export const sectionInputDigest = (plan: TeacherGuidePlan, sectionId: string) =>
  digest("teacher-guide-section-input/1.0.0", { planDigest: plan.planDigest, lessonPin: plan.lessonPin, sectionId });

// ------------------------------------------------------------------------------------------------ section schemas

const scriptLine = z.discriminatedUnion("kind", [
  /** Word-for-word: what the teacher says aloud. */
  z.strictObject({ kind: z.literal("SAY"), text: sentence, demonstrationRef: id.optional() }),
  /** What the teacher does, observably (writes, shows, moves among pairs). */
  z.strictObject({ kind: z.literal("TEACHER_DO"), text: sentence, demonstrationRef: id.optional() }),
  /** Learners act: what they do, for how long, and what success looks like. */
  z.strictObject({ kind: z.literal("LEARNERS_DO"), text: sentence, minutes: z.number().int().min(1).max(30), successLooksLike: sentence }),
]);
const question = z.strictObject({ ask: sentence, acceptableResponses: z.array(answer).min(1).max(8), likelyError: answer, correction: sentence, methodId: METHOD_ID.optional() });
const count = z.number().int().min(0).max(500);
/** A countable picture of the demonstration: the solution is verified from it by the method's declared check. */
const picture = z.strictObject({ description: sentence, total: count.min(1), selected: count.nullable(), groups: count.nullable(), takeGroups: count.nullable() });
const recheck = z.strictObject({ ask: sentence, expectedResponse: answer });

export const phaseSectionSchema = z.strictObject({
  sectionId: id, planDigest: sha, lessonPin: pinSchema,
  minutes: z.number().int().min(1).max(60), purpose: sentence, objectiveIds: z.array(id).min(1),
  script: z.array(scriptLine).min(3),
  /** Distinct instructional examples (never an assessment item). Empty is refused for explicit teaching by C5. */
  demonstrations: z.array(z.strictObject({
    exampleId: id, methodId: METHOD_ID.nullable(), picture, materials: z.array(short).min(1), steps: z.array(sentence).min(2), learnersShouldNotice: sentence,
    verifiedSolution: z.strictObject({ working: sentence, result: answer }), modelExplanation: sentence.optional(),
  })),
  questions: z.array(question).min(1),
  /** Distinct likely errors; each has a trigger, a correction and a recheck with the expected response. */
  errors: z.array(z.strictObject({
    errorId: id, misconceptionId: id.nullable(), likelyResponse: answer, trigger: sentence, correction: sentence, recheck,
  })),
  checkForUnderstanding: z.strictObject({ how: sentence, successLooksLike: sentence }),
  /** Transitions and collection count against the phase minutes. */
  transitions: z.array(z.strictObject({ what: sentence, minutes: z.number().int().min(0).max(10) })),
  /** Closure is assembled from the LAST timed phase only, inside its minutes. */
  closure: z.strictObject({ summary: sentence, assignment: sentence, nextDayReminder: sentence }).optional(),
});
export type PhaseSection = z.infer<typeof phaseSectionSchema>;

const administrationEntry = z.strictObject({
  taskResourceId: id, window: id.or(z.string().regex(/^[A-Z_]+$/)), deliveryWindow: z.string().regex(/^[A-Z0-9_]+$/).nullable(),
  scoring: z.enum(["KEYED", "ANALYTIC_RUBRIC", "NOT_SCORED"]),
  protectedReference: z.strictObject({ kind: z.enum(["ANSWER_KEY", "RUBRIC", "PROTECTED_SPEC"]), resourceId: id }).nullable(),
  /** Classroom minutes actually scheduled (null outside class) vs advisory guidance such as "10-15 minutes at home". */
  scheduledMinutes: z.number().int().min(1).max(60).nullable(), advisoryDuration: short.nullable(),
  instructions: sentence, accommodations: z.array(sentence).min(1),
});

export const teacherSupportSchema = z.strictObject({
  sectionId: z.literal(TEACHER_SUPPORT_ID), planDigest: sha, lessonPin: pinSchema,
  preface: z.strictObject({
    objectives: z.array(z.strictObject({ objectiveId: id, explanation: sentence })).min(1),
    priorKnowledge: z.array(sentence).min(1),
    materials: z.array(z.strictObject({ item: short, quantity: short, use: sentence, offlineSubstitute: short })).min(1),
    substitutions: z.array(sentence),
    preparation: z.array(sentence).min(1),
    printables: z.array(z.strictObject({ printableId: id, title: short, purpose: sentence, content: sentence })).min(1),
  }),
  appendix: z.strictObject({
    administration: z.array(administrationEntry).min(1),
    marking: z.array(sentence).min(1),
    differentiation: z.strictObject({ support: z.array(sentence).min(1), language: z.array(sentence).min(1), stretch: z.array(sentence).min(1) }),
    accessibility: z.array(z.strictObject({ need: short, adaptation: sentence })).min(2),
    intervention: z.array(z.strictObject({ misconceptionId: id.nullable(), trigger: sentence, action: sentence, recheck })).min(1),
    offlineSteps: z.array(sentence).min(1),
    followUp: z.array(sentence).min(1),
  }),
});
export type TeacherSupportSection = z.infer<typeof teacherSupportSchema>;

// --------------------------------------------------------------------------------------------- assembled + receipts

export type SectionReceipt = {
  sectionId: string; order: number; attempt: number; inputDigest: string; outputDigest: string;
  promptKey: string; promptVersion: string; promptHash: string;
  /** T2 REVISE (1): the run that produced the unit and the sha256 of its exact request. */
  executionId: string; requestSha256: string;
};
/** What CoS's TEACHER_GUIDE C5 checks run on. Preface first, the timed phases in plan order, appendix last. */
export type AssembledTeacherGuide = {
  kind: "TEACHER_GUIDE"; contractVersion: typeof TEACHER_GUIDE_VERSION; resourceId: string; planDigest: string;
  lessonPin: TeacherGuidePlan["lessonPin"]; totalMinutes: number;
  preface: TeacherSupportSection["preface"]; phases: PhaseSection[]; appendix: TeacherSupportSection["appendix"];
  sectionReceipts: SectionReceipt[]; assemblyDigest: string;
};

/** One generated unit as the dispatcher retained it: the exact response bytes and their digest, never a re-serialization. */
export type RetainedUnit = { sectionId: string; attempt: number; inputDigest: string; retainedBytes: string; outputDigest: string;
  promptKey: string; promptVersion: string; promptHash: string; executionId: string; requestSha256: string };
export const bytesDigest = (bytes: string) => createHash("sha256").update(bytes, "utf8").digest("hex");

export type AssemblyResult =
  | { status: "ASSEMBLED"; guide: AssembledTeacherGuide }
  /** Codes are `<code>:<sectionId>`: only those sections are retried. Never a whole-guide retry. */
  | { status: "REFUSED"; codes: string[] }
  /** A contradiction that cannot be assigned to one section safely: referred, never auto-repaired. */
  | { status: "REFER"; codes: string[] };

/** Deterministic solution check for a method, from the demonstration's countable picture. Nothing is inferred. */
export function methodVerified(check: MethodCheck, pic: { total: number; selected?: number | null; groups?: number | null; takeGroups?: number | null }, result: string): boolean {
  const r = plainMath(result).trim();
  if (check === "SELECTED_OVER_TOTAL") return pic.selected != null && pic.selected <= pic.total && r === `${pic.selected}/${pic.total}`;
  if (check === "EQUAL_GROUPS") return pic.groups != null && pic.takeGroups != null && pic.groups >= 2 && pic.total % pic.groups === 0
    && pic.takeGroups >= 1 && pic.takeGroups <= pic.groups && r === String((pic.total / pic.groups) * pic.takeGroups);
  return false;
}

/**
 * The trusted assembler. Verifies retained bytes and input digests (stale or cross-run substitution refused), exactly
 * the planned unique section ids, strict schemas, exact phase ids/order/minutes, learner time within each phase, closure
 * in the last phase only, the planned tasks once each with exact typed references, governed misconception ids and no
 * protected answer material. It infers and repairs nothing.
 */
export function assembleTeacherGuide(plan: TeacherGuidePlan, units: readonly RetainedUnit[], options: { protectedStrings: readonly string[]; executionId: string }): AssemblyResult {
  const codes: string[] = [];
  const planned = new Map(plan.sections.map((s) => [s.sectionId, s]));
  const seen = new Map<string, number>();
  for (const u of units) seen.set(u.sectionId, (seen.get(u.sectionId) ?? 0) + 1);
  for (const [sid, n] of seen) {
    if (!planned.has(sid)) codes.push(`tg_section_foreign:${plan.resourceId}`); // an extra unit cannot be assigned to a planned section
    else if (n > 1) codes.push(`tg_section_duplicate:${sid}`);
  }
  for (const s of plan.sections) if (!seen.has(s.sectionId)) codes.push(`tg_section_missing:${s.sectionId}`);
  if (codes.length) return { status: "REFUSED", codes };

  const parsed = new Map<string, unknown>();
  for (const u of units) {
    const sid = u.sectionId;
    if (bytesDigest(u.retainedBytes) !== u.outputDigest) { codes.push(`tg_section_bytes_mismatch:${sid}`); continue; }
    // A valid unit from another run (identical plan) is never transplanted: execution and request identity are bound.
    if (u.executionId !== options.executionId) { codes.push(`tg_section_foreign_execution:${sid}`); continue; }
    if (!/^[a-f0-9]{64}$/.test(u.requestSha256)) { codes.push(`tg_section_request_unbound:${sid}`); continue; }
    if (u.inputDigest !== sectionInputDigest(plan, sid)) { codes.push(`tg_section_stale_input:${sid}`); continue; }
    let value: unknown;
    try { value = JSON.parse(u.retainedBytes); } catch { codes.push(`tg_section_not_json:${sid}`); continue; }
    const schema = sid === TEACHER_SUPPORT_ID ? teacherSupportSchema : phaseSectionSchema;
    try { parsed.set(sid, schema.parse(value)); } catch (e) {
      if (!(e instanceof ZodError)) throw e;
      for (const issue of e.issues.slice(0, 12)) codes.push(`tg_schema_${issue.code}@${issue.path.join(".") || "$"}:${sid}`);
      continue;
    }
    const v = parsed.get(sid) as { sectionId: string; planDigest: string; lessonPin: unknown };
    if (v.sectionId !== sid) codes.push(`tg_section_id_mismatch:${sid}`);
    if (v.planDigest !== plan.planDigest || JSON.stringify(v.lessonPin) !== JSON.stringify(plan.lessonPin)) codes.push(`tg_section_stale_plan:${sid}`);
  }
  if (codes.length) return { status: "REFUSED", codes };

  const support = parsed.get(TEACHER_SUPPORT_ID) as TeacherSupportSection;
  const timed = plan.sections.filter((s) => s.minutes !== null);
  const phases = timed.map((s) => parsed.get(s.sectionId) as PhaseSection);
  const last = timed[timed.length - 1].sectionId;
  for (const [i, s] of timed.entries()) {
    const p = phases[i];
    if (p.minutes !== s.minutes) codes.push(`tg_phase_minutes_mismatch:${s.sectionId}`);
    const learnerMinutes = p.script.reduce((n, l) => n + (l.kind === "LEARNERS_DO" ? l.minutes : 0), 0) + p.transitions.reduce((n, t) => n + t.minutes, 0);
    if (learnerMinutes > s.minutes!) codes.push(`tg_phase_overbooked:${s.sectionId}`);
    if (!p.script.some((l) => l.kind === "SAY") || !p.script.some((l) => l.kind === "TEACHER_DO") || !p.script.some((l) => l.kind === "LEARNERS_DO")) codes.push(`tg_phase_script_incomplete:${s.sectionId}`);
    if ((s.sectionId === last) !== (p.closure !== undefined)) codes.push(`tg_closure_${s.sectionId === last ? "missing" : "outside_last_phase"}:${s.sectionId}`);
    for (const o of p.objectiveIds) if (!plan.objectiveIds.includes(o)) codes.push(`tg_objective_unknown:${s.sectionId}`);
    const errorIds = p.errors.map((e) => e.errorId);
    if (new Set(errorIds).size !== errorIds.length) codes.push(`tg_error_duplicate:${s.sectionId}`);
    for (const e of p.errors) if (e.misconceptionId !== null && !plan.misconceptionIds.includes(e.misconceptionId)) codes.push(`tg_misconception_ungoverned:${s.sectionId}`);
  }
  for (const o of plan.objectiveIds) if (!phases.some((p) => p.objectiveIds.includes(o))) codes.push(`tg_objective_uncovered:${timed[0].sectionId}`);
  // T2 C2b: objective set equality in the preface.
  const prefaceObjectives = support.preface.objectives.map((o) => o.objectiveId);
  if (prefaceObjectives.length !== plan.objectiveIds.length || new Set(prefaceObjectives).size !== prefaceObjectives.length
    || prefaceObjectives.some((o) => !plan.objectiveIds.includes(o))) codes.push(`tg_objective_set_mismatch:${TEACHER_SUPPORT_ID}`);
  // T2 C2b: explicit teaching cannot pass with empty models: at least two distinct demonstrations (D1, D2) and a D5 model.
  for (const [i, s] of timed.entries()) {
    const p = phases[i];
    // Any demonstration that names a method must verify arithmetically from its countable picture (no unverified maths).
    for (const d of p.demonstrations) {
      const m = d.methodId === null ? undefined : plan.methods.find((x) => x.methodId === d.methodId);
      if (d.methodId !== null && !m) codes.push(`tg_method_unknown:${s.sectionId}`);
      if (m && !methodVerified(m.check, d.picture, d.verifiedSolution.result)) codes.push(`tg_method_solution_unverified:${s.sectionId}`);
    }
    if (s.role === "EXPLICIT_MODEL") {
      const ids = p.demonstrations.map((d) => d.exampleId);
      if (ids.length < 2 || new Set(ids).size !== ids.length) codes.push(`tg_explicit_demonstrations_insufficient:${s.sectionId}`);
      // T2 REVISE (3): each required method demonstrated exactly once (a renamed id cannot duplicate a method), and
      // every demonstration is taught from the script, not only listed.
      for (const m of plan.methods) {
        const n = p.demonstrations.filter((d) => d.methodId === m.methodId).length;
        if (n === 0) codes.push(`tg_method_missing:${s.sectionId}`);
        if (n > 1) codes.push(`tg_method_duplicate:${s.sectionId}`);
      }
      const refs = new Set(p.script.flatMap((l) => (l.kind !== "LEARNERS_DO" && l.demonstrationRef ? [l.demonstrationRef] : [])));
      if (p.demonstrations.some((d) => !refs.has(d.exampleId))) codes.push(`tg_demonstration_unscripted:${s.sectionId}`);
      if (!p.demonstrations.some((d) => d.modelExplanation)) codes.push(`tg_explicit_model_explanation_missing:${s.sectionId}`);
    }
    // Guided practice: the governed reversal by exact id AND at least one other distinct error (unequal grouping).
    if (s.role === "GUIDED_PRACTICE" && plan.methods.some((m) => !p.questions.some((q) => q.methodId === m.methodId)))
      codes.push(`tg_guided_method_missing:${s.sectionId}`);
    if (s.role === "GUIDED_PRACTICE" && (p.errors.length < 2 || !p.errors.some((e) => e.misconceptionId !== null && plan.misconceptionIds.includes(e.misconceptionId))))
      codes.push(`tg_guided_errors_insufficient:${s.sectionId}`);
    // Every material a demonstration uses is supplied in the preface (no absent paper dependency).
    const supplied = new Set([...support.preface.materials.map((m) => m.item.toLowerCase()), ...support.preface.printables.map((x) => x.printableId), ...support.preface.printables.map((x) => x.title.toLowerCase())]);
    for (const d of p.demonstrations) for (const m of d.materials) if (!supplied.has(m) && !supplied.has(m.toLowerCase())) codes.push(`tg_material_unlisted:${s.sectionId}`);
  }

  // Administration: exactly the planned tasks once each, each with its exact typed reference, window and scoring.
  const admin = support.appendix.administration;
  for (const t of plan.tasks) {
    const entries = admin.filter((a) => a.taskResourceId === t.taskResourceId);
    if (entries.length === 0) codes.push(`tg_admin_task_missing:${TEACHER_SUPPORT_ID}`);
    else if (entries.length > 1) codes.push(`tg_admin_task_duplicate:${TEACHER_SUPPORT_ID}`);
    else {
      const a = entries[0];
      if (JSON.stringify(a.protectedReference) !== JSON.stringify(t.protectedReference)) codes.push(`tg_admin_reference_mismatch:${TEACHER_SUPPORT_ID}`);
      if (a.scoring !== t.scoring || a.window !== t.window) codes.push(`tg_admin_window_or_scoring_mismatch:${TEACHER_SUPPORT_ID}`);
      if (a.deliveryWindow !== t.deliveryWindow) codes.push(`tg_admin_delivery_window_mismatch:${TEACHER_SUPPORT_ID}`);
      // Untimed windows (homework, delayed, enrichment) schedule no classroom minutes; homework gives advisory guidance.
      if (t.deliveryWindow !== null && t.windowMinutes === null) {
        if (a.scheduledMinutes !== null) codes.push(`tg_admin_untimed_window_scheduled:${TEACHER_SUPPORT_ID}`);
        if (t.window === "NEXT_SCHOOL_DAY" && t.scoring !== "NOT_SCORED" && a.advisoryDuration === null) codes.push(`tg_admin_advisory_missing:${TEACHER_SUPPORT_ID}`);
      }
    }
  }
  // T2 REVISE (2): ONE shared budget per timed window (e.g. FOLLOW_UP_15): scheduled minutes of its tasks sum within it.
  const timedWindows = new Map(plan.tasks.filter((t) => t.deliveryWindow !== null && t.windowMinutes !== null).map((t) => [t.deliveryWindow!, t.windowMinutes!]));
  for (const [w, minutes] of timedWindows) {
    const inWindow = admin.filter((a) => plan.tasks.some((t) => t.taskResourceId === a.taskResourceId && t.deliveryWindow === w));
    if (inWindow.some((a) => a.scheduledMinutes === null)) codes.push(`tg_admin_window_unscheduled:${TEACHER_SUPPORT_ID}`);
    if (inWindow.reduce((n, a) => n + (a.scheduledMinutes ?? 0), 0) > minutes) codes.push(`tg_admin_window_overbooked:${TEACHER_SUPPORT_ID}`);
  }
  // Interventions are typed to governed misconceptions, and every governed misconception a phase raises has one.
  const interventions = support.appendix.intervention;
  if (interventions.some((x) => x.misconceptionId !== null && !plan.misconceptionIds.includes(x.misconceptionId))) codes.push(`tg_intervention_misconception_ungoverned:${TEACHER_SUPPORT_ID}`);
  const raised = new Set(phases.flatMap((p) => p.errors.flatMap((e) => (e.misconceptionId !== null && plan.misconceptionIds.includes(e.misconceptionId) ? [e.misconceptionId] : []))));
  for (const m of raised) if (!interventions.some((x) => x.misconceptionId === m)) codes.push(`tg_intervention_missing:${TEACHER_SUPPORT_ID}`);
  for (const a of admin) if (!plan.tasks.some((t) => t.taskResourceId === a.taskResourceId)) codes.push(`tg_admin_task_foreign:${TEACHER_SUPPORT_ID}`);

  // Protected answer material anywhere in the guide is refused at its section (keys stay in ANSWER_KEY/RUBRIC/specs).
  for (const sid of planned.keys()) {
    const text = JSON.stringify(parsed.get(sid));
    if (options.protectedStrings.some((x) => x.length >= 4 && text.includes(x))) codes.push(`tg_protected_material:${sid}`);
  }
  // An errorId defined in two sections with different corrections cannot be assigned to one section: REFER.
  const corrections = new Map<string, Set<string>>();
  for (const p of phases) for (const e of p.errors) corrections.set(e.errorId, new Set([...(corrections.get(e.errorId) ?? []), e.correction]));
  const refer = [...corrections].filter(([, c]) => c.size > 1).map(([eid]) => `tg_cross_section_contradiction:${eid}`);
  if (codes.length) return { status: "REFUSED", codes: [...new Set(codes)] };
  if (refer.length) return { status: "REFER", codes: refer };

  const receipts: SectionReceipt[] = plan.sections.map((s) => {
    const u = units.find((x) => x.sectionId === s.sectionId)!;
    return { sectionId: s.sectionId, order: s.order, attempt: u.attempt, inputDigest: u.inputDigest, outputDigest: u.outputDigest,
      promptKey: u.promptKey, promptVersion: u.promptVersion, promptHash: u.promptHash, executionId: u.executionId, requestSha256: u.requestSha256 };
  });
  const body = { kind: "TEACHER_GUIDE" as const, contractVersion: TEACHER_GUIDE_VERSION, resourceId: plan.resourceId, planDigest: plan.planDigest,
    lessonPin: plan.lessonPin, totalMinutes: plan.totalMinutes, preface: support.preface, phases, appendix: support.appendix, sectionReceipts: receipts };
  return { status: "ASSEMBLED", guide: { ...body, assemblyDigest: digest(TEACHER_GUIDE_VERSION, body) } };
}

// ----------------------------------------------------------------------------------------------------- rendering

const lines = (xs: readonly string[]) => xs.map((x) => `- ${x}`).join("\n");
/**
 * Deterministic rendering of the assembled guide into the DOCUMENT payload validateArtifact requires (validator
 * unchanged). Pure function of the guide: same guide, same bytes. Preface first, phases in plan order, appendix last.
 */
export function renderTeacherGuideDocument(guide: AssembledTeacherGuide, title: string) {
  return renderTeacherGuideWithUnits(guide, title).document;
}
/**
 * The rendered document plus, for every rendered section in order, the unit (section id) it was rendered from: the
 * preface and appendix headings come from the teacher-support unit, each phase heading from its phase unit. One
 * structure produces both, so the C6 record's section-to-unit binding cannot drift from the document.
 */
export function renderTeacherGuideWithUnits(guide: AssembledTeacherGuide, title: string) {
  const { preface: pre, appendix: app } = guide;
  const phase = (p: PhaseSection) => [
    `${p.minutes} minutes. ${p.purpose}`,
    p.script.map((l) => l.kind === "SAY" ? `SAY: "${l.text}"` : l.kind === "TEACHER_DO" ? `DO: ${l.text}` : `LEARNERS (${l.minutes} min): ${l.text} Success looks like: ${l.successLooksLike}`).join("\n"),
    ...p.demonstrations.map((d) => `Demonstration ${d.exampleId}${d.methodId ? ` (method ${d.methodId})` : ""}. Picture: ${d.picture.description} Materials: ${d.materials.join(", ")}.\n${lines(d.steps)}\nLearners should notice: ${d.learnersShouldNotice}\nWorked solution: ${d.verifiedSolution.working} Result: ${d.verifiedSolution.result}${d.modelExplanation ? `\nModel explanation: ${d.modelExplanation}` : ""}`),
    ...p.questions.map((q) => `ASK: ${q.ask}\nAcceptable responses: ${q.acceptableResponses.join("; ")}\nIf a learner says "${q.likelyError}": ${q.correction}`),
    ...p.errors.map((e) => `Likely error ${e.errorId}${e.misconceptionId ? ` (misconception ${e.misconceptionId})` : ""}: "${e.likelyResponse}". Watch for: ${e.trigger} Correct it: ${e.correction} Recheck: ${e.recheck.ask} Expected: ${e.recheck.expectedResponse}`),
    `Check for understanding: ${p.checkForUnderstanding.how} Success looks like: ${p.checkForUnderstanding.successLooksLike}`,
    ...p.transitions.map((t) => `Transition (${t.minutes} min): ${t.what}`),
    ...(p.closure ? [`Closure: ${p.closure.summary}\nAssignment: ${p.closure.assignment}\nNext school day: ${p.closure.nextDayReminder}`] : []),
  ].join("\n\n");
  const S = TEACHER_SUPPORT_ID;
  const rendered: { heading: string; text: string; unit: string }[] = [
    { unit: S, heading: "Preface: objectives and prior knowledge", text: [...pre.objectives.map((o) => `${o.objectiveId}: ${o.explanation}`), "Prior knowledge:", lines(pre.priorKnowledge)].join("\n") },
    { unit: S, heading: "Materials and substitutions", text: [...pre.materials.map((m) => `${m.item} (${m.quantity}): ${m.use} Offline substitute: ${m.offlineSubstitute}`), ...pre.substitutions].join("\n") },
    { unit: S, heading: "Preparation", text: lines(pre.preparation) },
    { unit: S, heading: "Printable resources", text: pre.printables.map((p) => `${p.title} [${p.printableId}]: ${p.purpose}\n${p.content}`).join("\n\n") },
    ...guide.phases.map((p) => ({ unit: p.sectionId, heading: `Phase: ${p.sectionId}`, text: phase(p) })),
    { unit: S, heading: "Administration", text: app.administration.map((a) => `${a.taskResourceId} (${a.window}, ${a.scoring}${a.scheduledMinutes ? `, ${a.scheduledMinutes} scheduled minutes` : ""}${a.advisoryDuration ? `, advisory ${a.advisoryDuration}` : ""}; scoring reference: ${a.protectedReference ? `${a.protectedReference.kind} ${a.protectedReference.resourceId}` : "none"}): ${a.instructions} Accommodations: ${a.accommodations.join(" ")}`).join("\n\n") },
    { unit: S, heading: "Marking", text: lines(app.marking) },
    { unit: S, heading: "Differentiation", text: [`Support:\n${lines(app.differentiation.support)}`, `Language:\n${lines(app.differentiation.language)}`, `Stretch:\n${lines(app.differentiation.stretch)}`].join("\n") },
    { unit: S, heading: "Accessibility", text: app.accessibility.map((a) => `${a.need}: ${a.adaptation}`).join("\n") },
    { unit: S, heading: "Intervention", text: app.intervention.map((i) => `When ${i.trigger} ${i.action} Recheck: ${i.recheck.ask} Expected: ${i.recheck.expectedResponse}`).join("\n") },
    { unit: S, heading: "Offline and paper steps", text: lines(app.offlineSteps) },
    { unit: S, heading: "Follow-up", text: lines(app.followUp) },
  ];
  const sections = rendered.map(({ heading, text }) => ({ heading, text }));
  const document = { kind: "DOCUMENT" as const, title, sections,
    textAlternative: `Teacher guide in ${sections.length} sections: ${sections.map((s) => s.heading).join("; ")}.`,
    keyboardPath: "Sections are read in order from the preface to the follow-up; each heading is a navigation landmark.",
    offlineInstructions: app.offlineSteps.join(" "),
    references: [guide.lessonPin.id] };
  return { document, units: rendered.map((r) => r.unit) };
}

// ------------------------------------------------------------------------------------------------------- contract

/** The exact contract for one section: schema generated from the assembler's own Zod schema, plus rules it cannot carry. */
export function sectionContract(plan: TeacherGuidePlan, sectionId: string): string {
  const s = plan.sections.find((x) => x.sectionId === sectionId);
  if (!s) throw new Error(`teacher_guide_section_unplanned:${sectionId}`);
  const support = sectionId === TEACHER_SUPPORT_ID;
  const last = plan.sections.filter((x) => x.minutes !== null).at(-1)!.sectionId;
  const schema = z.toJSONSchema(support ? teacherSupportSchema : phaseSectionSchema, { unrepresentable: "any" });
  const rules = [
    `Return exactly ONE JSON object for section ${JSON.stringify(sectionId)} of resource ${JSON.stringify(plan.resourceId)}.`,
    `sectionId = ${JSON.stringify(sectionId)}; planDigest = ${JSON.stringify(plan.planDigest)}; lessonPin = ${JSON.stringify(plan.lessonPin)} (exactly these).`,
    ...(support ? [
      `preface.objectives covers exactly these objective ids: ${JSON.stringify(plan.objectiveIds)}.`,
      `appendix.administration lists EXACTLY these tasks, each once, with exactly this window, deliveryWindow, scoring and typed protectedReference: ${JSON.stringify(plan.tasks.map((t) => ({ taskResourceId: t.taskResourceId, window: t.window, deliveryWindow: t.deliveryWindow, scoring: t.scoring, protectedReference: t.protectedReference })))}.`,
      `Timed delivery windows have ONE shared budget: the scheduledMinutes of all tasks in a window sum to at most its minutes ${JSON.stringify(Object.fromEntries(plan.tasks.filter((t) => t.windowMinutes !== null).map((t) => [t.deliveryWindow, t.windowMinutes])))}. Untimed windows have scheduledMinutes null; a next-school-day scored task in an untimed window (homework) states advisoryDuration (guidance only).`,
      `appendix.intervention: misconceptionId is null or one of ${JSON.stringify(plan.misconceptionIds)}; every governed misconception a phase raises has an intervention with its id.`,
    ] : [
      `minutes = ${s.minutes} exactly. LEARNERS_DO minutes plus transition minutes must not exceed ${s.minutes}.`,
      `Order requirement for this phase: ${s.what}`,
      `objectiveIds only from ${JSON.stringify(plan.objectiveIds)}. errors[].misconceptionId is null or one of ${JSON.stringify(plan.misconceptionIds)}; errorIds are unique.`,
      "script includes at least one SAY, one TEACHER_DO and one LEARNERS_DO line.",
      ...(s.role === "EXPLICIT_MODEL" && plan.methods.length ? [
        `Demonstrate EACH method exactly once (methodId): ${JSON.stringify(plan.methods)}. Each demonstration's picture gives the counts its check needs (SELECTED_OVER_TOTAL: total and selected, result "selected/total"; EQUAL_GROUPS: total, groups and takeGroups, result = total/groups*takeGroups); the result is verified from the picture.`,
        "Teach every demonstration from the script: a SAY or TEACHER_DO line names it in demonstrationRef.",
        "Demonstrate with the quantities of the lesson's own worked examples, never with new ones: a new one may be a quiz question.",
        "In steps and verifiedSolution.working every equation is true and nothing is called the result except verifiedSolution.result; working contains every number of that result."] : []),
      ...(s.role === "GUIDED_PRACTICE" ? ["Each question has its own correction, about its own likely error. Never repeat one correction for every question."] : []),
      ...(s.role === "INDEPENDENT_WORK" || s.role === "ASSESSMENT" ? [
        "Nobody teaches in this phase. The script, questions, corrections, errors[].correction and errors[].recheck.ask never say how to answer: no rule about the top or bottom number, the numerator, the denominator or equal groups, and no fraction or calculation. Give neutral directions, such as \"Read your response again.\" Only errors[].likelyResponse, errors[].trigger and errors[].recheck.expectedResponse may name the error, because the teacher reads them and never says them."] : []),
      ...(s.role === "GUIDED_PRACTICE" && plan.methods.length ? [`questions practise every method: each methodId ${JSON.stringify(plan.methods.map((m) => m.methodId))} appears on at least one question.`] : []),
      sectionId === last ? "Include closure (summary, assignment, next-day reminder) inside these minutes." : "Do NOT include closure (closure belongs to the last phase only).",
    ]),
    `Required content: ${s.requirement ?? "as the order requires"}`,
    "Every identifier is exact (no surrounding spaces). Never include answer keys, accepted answers or model answers for any assessment task.",
  ];
  return [`SECTION CONTRACT ${TEACHER_GUIDE_VERSION} for section ${sectionId} of ${plan.resourceId}.`,
    `JSON SCHEMA (generated from the assembler):\n${JSON.stringify(schema)}`,
    `RULES:\n${rules.map((r, i) => `${i + 1}. ${r}`).join("\n")}`].join("\n\n");
}

/** Phase ids for CoS's checkTeacherGuideCompleteness, from the plan's rule roles (never hard-coded ids). Null without roles. */
export function teacherGuideCheckPhases(plan: TeacherGuidePlan): { explicitPhaseId: string; guidedPhaseId: string; noTeachingPhaseIds: string[] } | null {
  const by = (role: PhaseRole) => plan.sections.filter((s) => s.role === role).map((s) => s.sectionId);
  const explicit = by("EXPLICIT_MODEL"), guided = by("GUIDED_PRACTICE");
  if (explicit.length !== 1 || guided.length !== 1) return null;
  return { explicitPhaseId: explicit[0], guidedPhaseId: guided[0], noTeachingPhaseIds: [...by("INDEPENDENT_WORK"), ...by("ASSESSMENT")] };
}
