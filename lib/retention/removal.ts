/**
 * Controlled removal of a learner's D-RET data (founder REVISE 2026-11-15, gate 3 item 5).
 *
 * Retention items are academic evidence of review delivery. They are NOT removed by ordinary deletes: the database refuses
 * any delete without an explicit transaction-local basis (trigger RetentionScheduleItem_delete_basis), and a learner
 * (Student) with items cannot be deleted at all (FK RESTRICT). There are exactly two removal paths:
 *   - DEMO_RESET: lib/demo/reset.ts, synthetic demo schools only.
 *   - LAWFUL_ERASURE: this function, for a recorded data-subject/lawful-deletion request. It is the D-RET hook for the
 *     platform's erasure process; it does not decide whether erasure is lawful (that decision and its record are owned
 *     outside D-RET and are referenced by `requestRef`).
 * One transaction: the account re-read FOR SHARE (still an ADMIN of the learner's school) -> the learner belongs to that
 * school -> basis LAWFUL_ERASURE -> delete only that learner's items in that school -> a REQUIRED audit row with the count
 * and request reference (no item content). An audit failure rolls the erasure back.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { logAuditRequired } from "@/lib/audit";

const MAX_REQUEST_REF = 200;
type Viewer = Readonly<{ id: string; role: string; schoolId: string | null | undefined }>;
type Tx = Pick<PrismaClient, "$queryRaw" | "retentionScheduleItem">;
export type ErasureResult = Readonly<{ ok: true; removed: number }> | Readonly<{ ok: false; code: "FORBIDDEN" | "INVALID_REQUEST" | "NOT_FOUND" }>;

export async function eraseLearnerRetentionData(
  db: Pick<PrismaClient, "$transaction">, viewer: Viewer, input: Readonly<{ studentId: string; requestRef: string }>,
): Promise<ErasureResult> {
  const requestRef = typeof input.requestRef === "string" ? input.requestRef.trim() : "";
  if (!requestRef || requestRef.length > MAX_REQUEST_REF || typeof input.studentId !== "string" || !input.studentId) return { ok: false, code: "INVALID_REQUEST" };
  if (!viewer.schoolId || !viewer.id) return { ok: false, code: "FORBIDDEN" };
  return db.$transaction(async (raw) => {
    const tx = raw as unknown as Tx;
    const account = (await tx.$queryRaw<Array<{ role: string; schoolId: string | null }>>(Prisma.sql`
      SELECT "role"::text AS "role", "schoolId" FROM "User" WHERE "id" = ${viewer.id} FOR SHARE`))[0];
    if (!account || account.role !== "ADMIN" || account.schoolId !== viewer.schoolId) return { ok: false, code: "FORBIDDEN" } as const;
    const learner = (await tx.$queryRaw<Array<{ schoolId: string | null }>>(Prisma.sql`
      SELECT u."schoolId" FROM "Student" s JOIN "User" u ON u."id" = s."userId" WHERE s."id" = ${input.studentId} FOR SHARE OF s`))[0];
    if (!learner || learner.schoolId !== viewer.schoolId) return { ok: false, code: "NOT_FOUND" } as const;
    const where = { studentId: input.studentId, schoolId: viewer.schoolId! };
    const count = await tx.retentionScheduleItem.count({ where });
    // founder gate-3 R2: the database deletes only after this transaction holds the ADMIN's audit row for this learner
    await logAuditRequired({ userId: viewer.id, schoolId: viewer.schoolId!, action: "retention.learner_data.erased", resourceType: "Student",
      resourceId: input.studentId, details: { removed: count, requestRef, basis: "LAWFUL_ERASURE" } }, tx as never);
    await tx.$queryRaw(Prisma.sql`SELECT set_config('liberialearn.retention_delete_basis', ${"LAWFUL_ERASURE"}, true)`);
    const { count: removed } = await tx.retentionScheduleItem.deleteMany({ where });
    return { ok: true, removed } as const;
  });
}
