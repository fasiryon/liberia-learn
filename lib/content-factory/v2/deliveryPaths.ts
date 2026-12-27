import { ENRICHMENT_WINDOW } from "./orderV11";
import type { UnitBlueprint } from "./blueprint";

/**
 * D-RET option A (T1 12-13, CoS GO): every MEASURED task of a package resolves to exactly one implemented delivery path, or
 * it is delivery-pending. This replaces the kind-based check (TRANSFER/EXTENSION/DELAYED only), which never examined
 * other windows (Atlas 12-13: quiz-explain and homework were unchecked).
 *
 *  LESSON      IN_LESSON / PRE_LESSON, or END_OF_LESSON in a same-lesson window (has minutes, no `when`)
 *  FOLLOW_UP   NEXT_SCHOOL_DAY in a window with the approved timing and that states its minutes;
 *              placed by lib/learner-experience/day/followUp.ts, delivered as the window's Assessment V2 form
 *  HOMEWORK    (T2 ruling 12-13) a task of a HOMEWORK resource, NEXT_SCHOOL_DAY, in a window that holds only homework and whose
 *              `when` starts "next school day" and says it collects: assigned at the close of the lesson day, collected the next
 *              school day before new teaching (placeHomework), as its own keyed Assessment V2 form. Never in a follow-up budget.
 *  ENRICHMENT  an optional, unscored EXTENSION in ENRICHMENT_OPTIONAL; offered in the lesson day's SUPPORT/END_OF_DAY block
 *  D_RET       DELAYED with a delay the D-RET scheduler accepts (dretComponentFor)
 *  null        anything else: pending, never guessed (a homework window with no stated `when`, homework placed in the
 *              follow-up window, a follow-up task in a homework window, or END_OF_LESSON in a later window)
 * A blueprint without 1.1.0 windows keeps the earlier rule exactly.
 */
export type DeliveryPath = "LESSON" | "FOLLOW_UP" | "HOMEWORK" | "ENRICHMENT" | "D_RET";
type Task = UnitBlueprint["assessmentPlan"][number];
type V11 = NonNullable<NonNullable<UnitBlueprint["packageRequirements"]>["orderV11"]>;

// Only these two reviewed next-school-day contracts have implemented placement.
const FOLLOW_UP_WHEN = "next school day, before new teaching";
const HOMEWORK_WHEN = "next school day, at the beginning of the Mathematics period, before new teaching, collect the independent practice assigned at the end of the preceding lesson day";
/** Is this TASK homework (its resource is a HOMEWORK resource)? Required, so no caller can skip the separation. */
export type IsHomework = (taskId: string) => boolean;
export const homeworkTasksOf = (blueprint: Pick<UnitBlueprint, "resources" | "assessmentPlan">): IsHomework => {
  const resources = new Set(blueprint.resources.filter((r) => r.kind === "HOMEWORK").map((r) => r.id));
  const tasks = new Set(blueprint.assessmentPlan.filter((t) => resources.has(t.resourceId)).map((t) => t.id));
  return (id) => tasks.has(id);
};

export function deliveryPathFor(t: Task, v11: V11 | undefined, dret: (t: Task) => unknown | null, isHomework: IsHomework): DeliveryPath | null {
  if (v11) {
    const window = v11.evidenceWindows[t.id];
    if (isHomework(t.id) !== (window === "HOMEWORK")) return null;
    if ((window === "HOMEWORK" || window === "FOLLOW_UP_15") && t.timing !== "NEXT_SCHOOL_DAY") return null;
  }
  if (t.timing === "DELAYED") return dret(t) === null ? null : "D_RET";
  if (!v11) {
    // Pre-1.1.0 rule, unchanged: only transfer/extension outside the scheduler were pending.
    if (t.kind === "TRANSFER_TASK" || t.kind === "EXTENSION") return null;
    return t.timing === "NEXT_SCHOOL_DAY" ? null : "LESSON";
  }
  const window = v11.evidenceWindows[t.id];
  if (window === null) return "LESSON"; // unmeasured, item-free in-lesson instruction (1.1.0 measuredEvidence=false)
  if (t.timing === "IN_LESSON" || t.timing === "PRE_LESSON") return "LESSON";
  const def = window === undefined ? undefined : v11.deliveryWindows[window];
  if (!def || !def.evidence.includes(t.id)) return null;
  if (t.timing === "NEXT_SCHOOL_DAY") {
    const homework = isHomework(t.id), tasks = def.evidence;
    if (homework) return def.when === HOMEWORK_WHEN && tasks.every(isHomework) ? "HOMEWORK" : null;
    return window === "FOLLOW_UP_15" && def.minutes === 15 && def.when === FOLLOW_UP_WHEN &&
      !tasks.some(isHomework) ? "FOLLOW_UP" : null;
  }
  // END_OF_LESSON
  if (window === ENRICHMENT_WINDOW) return t.kind === "EXTENSION" && t.optional === true && t.scoring === "NOT_SCORED" ? "ENRICHMENT" : null;
  if (def.when) return null; // a later window labelled END_OF_LESSON is a mislabel: pending until the order says when
  return def.minutes ? "LESSON" : null;
}

/** The NEXT_SCHOOL_DAY deliveries of a package: one Assessment V2 form per (resource, window), with the window's minutes. */
export function followUpDeliveries(blueprint: Pick<UnitBlueprint, "assessmentPlan" | "packageRequirements" | "resources">) {
  const v11 = blueprint.packageRequirements?.orderV11;
  if (!v11) return [];
  const isHomework = homeworkTasksOf(blueprint);
  const groups = new Map<string, { resourceId: string; window: string; minutes: number; taskIds: string[] }>();
  for (const t of blueprint.assessmentPlan) {
    if (t.timing !== "NEXT_SCHOOL_DAY" || isHomework(t.id)) continue;
    if (deliveryPathFor(t, v11, () => null, isHomework) !== "FOLLOW_UP") throw Error(`follow_up_window_invalid:${t.id}`);
    const window = v11.evidenceWindows[t.id], def = window ? v11.deliveryWindows[window] : undefined;
    if (!window || !def?.minutes || def.when !== FOLLOW_UP_WHEN) throw Error(`follow_up_window_invalid:${t.id}`);
    const key = `${t.resourceId}|${window}`;
    const g = groups.get(key) ?? { resourceId: t.resourceId, window, minutes: def.minutes, taskIds: [] };
    g.taskIds.push(t.id); groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.resourceId.localeCompare(b.resourceId));
}

/**
 * The homework collections of a package (T2 ruling 12-13): one keyed Assessment V2 form per (resource, window), assigned at the
 * close of the lesson day and collected the next school day. `minutes` is the window's own collection allowance (null when the
 * order states none), accounted separately from any follow-up window.
 */
export function homeworkDeliveries(blueprint: Pick<UnitBlueprint, "assessmentPlan" | "packageRequirements" | "resources">) {
  const v11 = blueprint.packageRequirements?.orderV11;
  if (!v11) return [];
  const isHomework = homeworkTasksOf(blueprint);
  const groups = new Map<string, { resourceId: string; window: string; minutes: number | null; taskIds: string[] }>();
  for (const t of blueprint.assessmentPlan) {
    if (!isHomework(t.id)) continue;
    if (t.timing !== "NEXT_SCHOOL_DAY") throw Error(`homework_timing_invalid:${t.id}`);
    if (deliveryPathFor(t, v11, () => null, isHomework) !== "HOMEWORK") throw Error(`homework_window_invalid:${t.id}`);
    const window = v11.evidenceWindows[t.id]!, key = `${t.resourceId}|${window}`;
    const g = groups.get(key) ?? { resourceId: t.resourceId, window, minutes: v11.deliveryWindows[window]?.minutes ?? null, taskIds: [] };
    g.taskIds.push(t.id); groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.resourceId.localeCompare(b.resourceId));
}

/** Optional enrichment offered after the lesson (never counted toward the objective). */
export function enrichmentTasks(blueprint: Pick<UnitBlueprint, "assessmentPlan" | "packageRequirements" | "resources">) {
  const v11 = blueprint.packageRequirements?.orderV11;
  const isHomework = homeworkTasksOf(blueprint);
  return v11 ? blueprint.assessmentPlan.filter((t) => deliveryPathFor(t, v11, () => null, isHomework) === "ENRICHMENT").map((t) => t.id) : [];
}
