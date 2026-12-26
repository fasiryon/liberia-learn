/**
 * D-RET targeted review (founder decision 2026-11-14; artifacts/v4-coordination/T1-DRET-SURFACE-DECISIONS-20261114.md).
 *
 * A learner opens one of their due reviews: the governed next-action route receives ?retentionItemId and asks this
 * module whether the hint may restrict the governed decision, and to which candidates. Read only; it never claims.
 * Credit is still decided only by the claim in the evidence transaction (completionClaim.ts), on the item's objective.
 *
 * - DRET_ENABLED off: DISABLED, nothing read (the route then behaves exactly as without the hint).
 * - Only the learner's own item: the query is scoped by schoolId + Student.id; anything else is NOT_AVAILABLE.
 * - Only DUE (credit possible) or MISSED (late review, no credit) on the server clock; every other state, and a school
 *   without a calendar, is NOT_AVAILABLE (fail closed).
 * - Candidates = exactly the governed inventory activities for the item's objective in the learner's release; no
 *   reviewed resource -> NO_RESOURCE, never an unrelated activity.
 */
import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { CurriculumOntologyRelease } from "@/lib/learning-authority/governedGrade4Math";
import { governedInventoryForRelease, resolveObjective } from "@/lib/learning-authority/governedInventoryRuntime";
import { loadSchoolCalendar } from "./calendar";
import { isDretEnabled } from "./scheduleItems";
import { canEarnRetention, itemView, type Timeliness } from "./schedulePolicy";

type TargetDb = Pick<PrismaClient, "school" | "academicYear" | "schoolClosure" | "retentionScheduleItem" | "enrollment">;
type Row = { id: string; classId: string; objectiveId: string; minDueDate: string; completedAt: Date | null; excusedAt: Date | null;
  dueOnAtCompletion: string | null; lastGraceDayAtCompletion: string | null; timeliness: Timeliness | null };

export const RETENTION_REVIEW_IDEMPOTENCY_PREFIX = "student-retention-review-v1:" as const;
const MAX_ITEM_ID = 128;

export type RetentionReviewTarget =
  | Readonly<{ ok: true; itemId: string; objectiveId: string; state: "DUE" | "MISSED"; earnsRetentionCredit: boolean;
      candidateIds: readonly string[]; idempotencyKey: string }>
  | Readonly<{ ok: false; code: "DISABLED" | "NOT_AVAILABLE" | "NO_RESOURCE" }>;

const iso = (v: Date | null) => (v ? v.toISOString() : null);

export function retentionReviewIdempotencyKey(scope: Readonly<{ schoolId: string; studentId: string }>, itemId: string): string {
  const digest = createHash("sha256").update(`${scope.schoolId}\u0000${scope.studentId}\u0000${itemId}`).digest("hex").slice(0, 32);
  return `${RETENTION_REVIEW_IDEMPOTENCY_PREFIX}${digest}`;
}

export async function resolveRetentionReviewTarget(
  db: TargetDb, scope: Readonly<{ schoolId: string; studentId: string }>, itemId: string, now: Date,
  release: CurriculumOntologyRelease, opts: Readonly<{ enabled?: boolean }> = {},
): Promise<RetentionReviewTarget> {
  if (!(opts.enabled ?? isDretEnabled())) return { ok: false, code: "DISABLED" };
  if (typeof itemId !== "string" || itemId.length === 0 || itemId.length > MAX_ITEM_ID || !scope.schoolId || !scope.studentId) {
    return { ok: false, code: "NOT_AVAILABLE" };
  }
  const found = (await db.retentionScheduleItem.findFirst({
    where: { id: itemId, schoolId: scope.schoolId, studentId: scope.studentId },
    select: { id: true, classId: true, objectiveId: true, minDueDate: true, completedAt: true, excusedAt: true,
      dueOnAtCompletion: true, lastGraceDayAtCompletion: true, timeliness: true },
  })) as Row | null;
  if (!found) return { ok: false, code: "NOT_AVAILABLE" };
  // founder gate-3 R2 ("stay as history"): a class the learner has left keeps its records as history; no review of them
  const enrolled = await db.enrollment.findFirst({ where: { studentId: scope.studentId, classId: found.classId }, select: { id: true } });
  if (!enrolled) return { ok: false, code: "NOT_AVAILABLE" };
  const calendar = await loadSchoolCalendar(db, scope.schoolId);
  if (!calendar) return { ok: false, code: "NOT_AVAILABLE" };
  const view = itemView({ minDueDate: found.minDueDate, completedAt: iso(found.completedAt), excusedAt: iso(found.excusedAt),
    dueOnAtCompletion: found.dueOnAtCompletion, lastGraceDayAtCompletion: found.lastGraceDayAtCompletion, timeliness: found.timeliness }, calendar, now);
  if (view.state !== "DUE" && view.state !== "MISSED") return { ok: false, code: "NOT_AVAILABLE" };

  const resolution = resolveObjective(governedInventoryForRelease(release), found.objectiveId);
  if (resolution.status !== "GOVERNED" || resolution.activities.length === 0) return { ok: false, code: "NO_RESOURCE" };
  const candidateIds = Object.freeze([...new Set(resolution.activities.map((a) => `${a.bindingId}:${a.evidenceType.toLowerCase()}`))].sort());
  return Object.freeze({ ok: true, itemId: found.id, objectiveId: found.objectiveId, state: view.state,
    earnsRetentionCredit: canEarnRetention(view.state), candidateIds, idempotencyKey: retentionReviewIdempotencyKey(scope, found.id) });
}
