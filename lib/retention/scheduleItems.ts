/**
 * D-RET: the flag and the pure item builder used by the lesson-completion hook. Items are built from a pinned plan
 * (lib/retention/planResolver) and written by the server inside the completion transaction; nothing here does I/O.
 */
import type { RetentionPlan } from "./planResolver";
import { RETENTION_SCHEDULE_POLICY_ID, minDueDate } from "./schedulePolicy";

/** DRET_ENABLED defaults OFF; only the exact value "true" (trimmed, any case) turns it on. */
export const isDretEnabled = (): boolean => process.env.DRET_ENABLED?.trim().toLowerCase() === "true";

export type RetentionItemInput = Readonly<{
  plan: RetentionPlan; schoolId: string; studentId: string; classId: string; scheduledWorkId: string; anchorAt: Date; timezone: string;
  /** Required by a QUIZ_PART_A_ATTEMPT plan: the learner's quiz part A attempt, from the path that delivered it. */
  quizPartAAttempt?: Readonly<{ attemptId: string; submittedAt: Date }>;
}>;

/** One row per plan task; the due date is the anchor's local date in the school timezone + the task's delay. */
export function buildRetentionItems(input: RetentionItemInput) {
  const { plan } = input;
  let anchorAt = input.anchorAt;
  if (plan.anchor === "QUIZ_PART_A_ATTEMPT") {
    // Never guessed from the completion time (CoS B3): no attempt, no items.
    const attempt = input.quizPartAAttempt;
    if (!attempt || !attempt.attemptId || Number.isNaN(attempt.submittedAt.getTime())) throw new Error("retention_anchor_quiz_part_a_required");
    if (attempt.submittedAt.getTime() > input.anchorAt.getTime()) throw new Error("retention_anchor_attempt_after_completion");
    anchorAt = attempt.submittedAt;
  }
  return plan.tasks.map((task) => ({
    schoolId: input.schoolId, studentId: input.studentId, classId: input.classId, scheduledWorkId: input.scheduledWorkId,
    contentId: plan.contentId, packageId: plan.packageId, packageVersion: plan.version, packageHash: plan.packageHash,
    taskId: task.taskId, objectiveId: task.objectiveId, component: task.component, required: task.required,
    policyId: RETENTION_SCHEDULE_POLICY_ID, delayDays: task.delayDays, anchorAt,
    minDueDate: minDueDate(anchorAt, task.delayDays, input.timezone),
  }));
}
