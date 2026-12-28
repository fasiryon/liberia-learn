/**
 * D-RET completion claim (spec §3 "Complete"; founder 2026-11-13; CoS Q1/Q2). Call ONLY with the transaction client of
 * the governed evidence write (masteryWriter, DRET on), so the item and the evidence commit together.
 *
 * The learner's own open items for the evidence's objective are locked FOR UPDATE in a stable order, so a racing excuse
 * (lib/retention/excuse.ts, same row lock) or a duplicate claim serializes. States are evaluated on the school calendar at
 * the capture time. Only DUE or MISSED can be completed: the earliest is claimed and its completion facts are frozen in
 * the same conditional write (DB CHECKs + preserve-facts trigger back them). DUE -> ON_TIME -> earns the retention probe;
 * MISSED -> LATE -> completion recorded, no probe (no make-up credit). SCHEDULED is never claimed (practice only).
 */
import { Prisma } from "@prisma/client";
import { loadSchoolCalendar } from "./calendar";
import { completionFacts, earnsRetentionProbe, itemState, type StoredItem, type Timeliness } from "./schedulePolicy";

/** Tolerated skew between a capture time and the server clock. */
export const CAPTURE_FUTURE_SKEW_MS = 5 * 60 * 1000;

type ClaimTx = Parameters<typeof loadSchoolCalendar>[0] & {
  $queryRaw: <T = unknown>(query: Prisma.Sql) => Promise<T>;
  retentionScheduleItem: { updateMany: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<{ count: number }> };
};
type OpenRow = { id: string; taskId: string; minDueDate: string; completedAt: Date | null; excusedAt: Date | null;
  dueOnAtCompletion: string | null; lastGraceDayAtCompletion: string | null; timeliness: Timeliness | null };

export type ClaimInput = Readonly<{ schoolId: string; studentId: string; objectiveId: string | null; evidenceId: string; occurredAt: Date }>;
export type ClaimResult =
  | Readonly<{ claimed: true; itemId: string; timeliness: Timeliness; earnsProbe: boolean }>
  | Readonly<{ claimed: false; reason: "NO_OBJECTIVE" | "FUTURE_CAPTURE" | "CALENDAR_MISSING" | "NO_OPEN_ITEM" | "NOT_DUE_YET" | "CONFLICT" }>;

const stored = (r: OpenRow): StoredItem => ({
  minDueDate: r.minDueDate, completedAt: r.completedAt ? r.completedAt.toISOString() : null, excusedAt: r.excusedAt ? r.excusedAt.toISOString() : null,
  dueOnAtCompletion: r.dueOnAtCompletion, lastGraceDayAtCompletion: r.lastGraceDayAtCompletion, timeliness: r.timeliness,
});

export async function claimRetentionItem(tx: ClaimTx, input: ClaimInput, now: Date = new Date()): Promise<ClaimResult> {
  if (!input.objectiveId) return { claimed: false, reason: "NO_OBJECTIVE" };
  if (!(input.occurredAt instanceof Date) || Number.isNaN(input.occurredAt.getTime()) ||
    input.occurredAt.getTime() > now.getTime() + CAPTURE_FUTURE_SKEW_MS) return { claimed: false, reason: "FUTURE_CAPTURE" };

  const calendar = await loadSchoolCalendar(tx, input.schoolId);
  if (!calendar) return { claimed: false, reason: "CALENDAR_MISSING" };

  const rows = await tx.$queryRaw<OpenRow[]>(Prisma.sql`
    SELECT "id", "taskId", "minDueDate", "completedAt", "excusedAt", "dueOnAtCompletion", "lastGraceDayAtCompletion", "timeliness"
    FROM "RetentionScheduleItem"
    WHERE "schoolId" = ${input.schoolId} AND "studentId" = ${input.studentId} AND "objectiveId" = ${input.objectiveId}
      AND "completedAt" IS NULL AND "excusedAt" IS NULL
      -- founder gate-3 R2 ("stay as history"): a class the learner has left keeps its records as history; never claimed
      -- A transfer that starts after this check must wait for the evidence transaction.
      AND EXISTS (
        SELECT 1 FROM "Enrollment" e
        WHERE e."studentId" = "RetentionScheduleItem"."studentId" AND e."classId" = "RetentionScheduleItem"."classId"
        FOR SHARE
      )
    ORDER BY "minDueDate", "taskId", "id"
    FOR UPDATE`);
  if (rows.length === 0) return { claimed: false, reason: "NO_OPEN_ITEM" };

  let sawScheduled = false;
  for (const r of rows) {
    const item = stored(r);
    const facts = completionFacts(item, calendar, input.occurredAt);
    if (!facts) {
      if (itemState(item, calendar, input.occurredAt) === "SCHEDULED") sawScheduled = true;
      continue;
    }
    const written = await tx.retentionScheduleItem.updateMany({
      where: { id: r.id, schoolId: input.schoolId, studentId: input.studentId, completedAt: null, excusedAt: null },
      data: { completedAt: input.occurredAt, completedEvidenceId: input.evidenceId, ...facts },
    });
    if (written.count !== 1) return { claimed: false, reason: "CONFLICT" };
    return { claimed: true, itemId: r.id, timeliness: facts.timeliness, earnsProbe: earnsRetentionProbe(facts.timeliness) };
  }
  return { claimed: false, reason: sawScheduled ? "NOT_DUE_YET" : "CALENDAR_MISSING" };
}
