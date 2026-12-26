/**
 * D-RET retention plan resolver (CoS guardrails, 2026-11-13). Lesson completion learns which timed tasks a lesson
 * carries ONLY from an explicit, hash-pinned registry of plans. A plan whose recomputed hash differs from its pin, or
 * that breaks the policy, makes the whole registry refuse to build: it is never partially used.
 *
 * The PRODUCTION registry is EMPTY today: no learner-facing lesson is a delivered v2 package yet, so every lesson
 * resolves to null and lesson completion creates no schedule item. Claim boundary: target 6 is proven for the
 * MECHANISM; no learner receives timed tasks until v2 package delivery ships and pins entries here.
 */
import { createHash } from "node:crypto";
import { MIN_DELAY_DAYS } from "./schedulePolicy";

export type RetentionComponent = "RETENTION_REVIEW" | "TRANSFER_TASK" | "HOMEWORK" | "EXTENSION";
export type RetentionTask = Readonly<{ taskId: string; objectiveId: string; component: RetentionComponent; required: boolean; delayDays: number }>;
/**
 * What a plan schedules from. Absent = the lesson completion (unchanged behaviour). QUIZ_PART_A_ATTEMPT (CoS B3, owner ChatGPT
 * correction 6): due dates run from the learner's quiz part A attempt, and items are refused without one.
 */
export type RetentionAnchor = "QUIZ_PART_A_ATTEMPT";
export type RetentionPlanBody = Readonly<{ contentId: string; packageId: string; version: string; tasks: readonly RetentionTask[]; anchor?: RetentionAnchor }>;
/** A pinned plan: `packageHash` is sha256 over the canonical plan body. */
export type RetentionPlan = RetentionPlanBody & Readonly<{ packageHash: string }>;
export type PlanResolver = (contentId: string) => RetentionPlan | null;

const COMPONENTS: readonly RetentionComponent[] = ["RETENTION_REVIEW", "TRANSFER_TASK", "HOMEWORK", "EXTENSION"];

/** sha256 over the canonical plan body; any other field (including a stored packageHash) is ignored. */
export function retentionPlanHash(plan: RetentionPlanBody): string {
  const canonical = JSON.stringify({
    contentId: plan.contentId, packageId: plan.packageId, version: plan.version,
    tasks: plan.tasks.map((t) => ({ taskId: t.taskId, objectiveId: t.objectiveId, component: t.component, required: t.required, delayDays: t.delayDays })),
    // Only present when declared, so every plan without an anchor keeps its pinned hash byte-for-byte.
    ...(plan.anchor !== undefined ? { anchor: plan.anchor } : {}),
  });
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

function assertPlan(plan: RetentionPlan): void {
  if (plan.tasks.length === 0) throw new Error("retention_plan_tasks_required");
  if (plan.anchor !== undefined && plan.anchor !== "QUIZ_PART_A_ATTEMPT") throw new Error(`retention_plan_anchor_unknown:${String(plan.anchor)}`);
  if (retentionPlanHash(plan) !== plan.packageHash) throw new Error(`retention_plan_hash_mismatch:${plan.contentId}`);
  const keys = new Set<string>();
  for (const t of plan.tasks) {
    if (!COMPONENTS.includes(t.component)) throw new Error(`retention_plan_component_unknown:${t.component}`);
    if (!Number.isInteger(t.delayDays) || t.delayDays < MIN_DELAY_DAYS) throw new Error("retention_delay_below_policy_minimum");
    if (t.component === "EXTENSION" && t.required) throw new Error("retention_extension_must_be_optional");
    const key = `${t.taskId}\u0000${t.objectiveId}`;
    if (keys.has(key)) throw new Error(`retention_plan_task_duplicate:${t.taskId}`);
    keys.add(key);
  }
}

/** Builds a resolver from pinned plans; throws (refusing the whole registry) on any invalid entry. */
export function createPlanResolver(plans: readonly RetentionPlan[]): PlanResolver {
  const byContent = new Map<string, RetentionPlan>();
  for (const plan of plans) {
    assertPlan(plan);
    if (byContent.has(plan.contentId)) throw new Error(`retention_plan_duplicate_content:${plan.contentId}`);
    byContent.set(plan.contentId, Object.freeze({ ...plan, tasks: Object.freeze(plan.tasks.map((t) => Object.freeze({ ...t }))) }));
  }
  return (contentId) => byContent.get(contentId) ?? null;
}

/** EMPTY by design until v2 package delivery ships (see header). Adding an entry is a reviewed, hash-pinned change. */
export const PRODUCTION_RETENTION_PLANS: readonly RetentionPlan[] = Object.freeze([]);
export const productionPlanResolver: PlanResolver = createPlanResolver(PRODUCTION_RETENTION_PLANS);
