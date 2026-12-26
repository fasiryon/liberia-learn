/**
 * D-RET excuse write (spec §3; CoS correction: the ONLY teacher write is EXCUSE). The class teacher of the item's class,
 * or an ADMIN of its school, excuses a still-open retention item with a reason. No extend, reschedule, backdate,
 * completion or credit. One transaction (homework/review pattern):
 *   1. the account row FOR SHARE must still match the session (role, school): a revocation that commits first is seen,
 *      a later one waits for this transaction;
 *   2. the item FOR UPDATE within the viewer's school (another school's item is NOT_FOUND, indistinguishable). The
 *      completion claim locks the same row, so an excuse and a completion serialize and exactly one wins;
 *   3. class.grade.official on the transaction client (lib/retention/excuseAuthority.ts, INTERIM mirror until FD-2's
 *      classAuthority lands on main);
 *   4. a conditional write that only matches an open item (DB CHECK done_or_excused + preserve-facts trigger back it);
 *   5. a REQUIRED audit row in the same transaction: an audit failure rolls the excuse back.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { logAuditRequired } from "@/lib/audit";
import { authorizeRetentionExcuse, type ExcuseAuthorityDb } from "./excuseAuthority";
import { isDretEnabled } from "./scheduleItems";

export const MAX_EXCUSE_REASON = 500;
type Viewer = Readonly<{ id: string; role: string; schoolId: string | null | undefined }>;
type ExcuseDb = Pick<PrismaClient, "$transaction">;
type Tx = ExcuseAuthorityDb & {
  retentionScheduleItem: { updateMany: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<{ count: number }> };
  auditLog: { create: (args: { data: Record<string, unknown> }) => Promise<unknown> };
};
type LockedItem = { id: string; schoolId: string; classId: string; studentId: string; completedAt: Date | null; excusedAt: Date | null };

export type ExcuseResult =
  | Readonly<{ ok: true; itemId: string; excusedAt: string }>
  | Readonly<{ ok: false; code: "DISABLED" | "INVALID_REASON" | "FORBIDDEN" | "NOT_FOUND" | "ALREADY_COMPLETED" | "ALREADY_EXCUSED" | "CONFLICT" | "LEARNER_LEFT_CLASS" }>;

const fail = (code: Extract<ExcuseResult, { ok: false }>["code"]): ExcuseResult => ({ ok: false, code });

export async function excuseRetentionItem(
  db: ExcuseDb, viewer: Viewer, input: Readonly<{ itemId: string; reason: string }>, now: Date = new Date(),
  opts: Readonly<{ enabled?: boolean }> = {},
): Promise<ExcuseResult> {
  if (!(opts.enabled ?? isDretEnabled())) return fail("DISABLED");
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length === 0 || reason.length > MAX_EXCUSE_REASON) return fail("INVALID_REASON");
  const schoolId = viewer.schoolId;
  if (!schoolId || !viewer.id || typeof input.itemId !== "string" || input.itemId.length === 0) return fail("FORBIDDEN");

  return db.$transaction(async (raw) => {
    const tx = raw as unknown as Tx;
    const account = (await tx.$queryRaw<Array<{ id: string; role: string; schoolId: string | null }>>(Prisma.sql`
      SELECT "id", "role"::text AS "role", "schoolId" FROM "User" WHERE "id" = ${viewer.id} FOR SHARE`))[0];
    if (!account || account.role !== viewer.role || account.schoolId !== schoolId) return fail("FORBIDDEN");

    const item = (await tx.$queryRaw<LockedItem[]>(Prisma.sql`
      SELECT "id", "schoolId", "classId", "studentId", "completedAt", "excusedAt" FROM "RetentionScheduleItem"
      WHERE "id" = ${input.itemId} AND "schoolId" = ${schoolId} FOR UPDATE`))[0];
    if (!item) return fail("NOT_FOUND");

    const decision = await authorizeRetentionExcuse(tx, { id: account.id, role: account.role, schoolId }, item.classId);
    if (!decision.allowed) return fail("FORBIDDEN");
    if (item.completedAt) return fail("ALREADY_COMPLETED");
    if (item.excusedAt) return fail("ALREADY_EXCUSED");
    // founder decision "stay as history" (Atlas R3 return): a departed learner's open record is history, not excusable.
    // The enrolment is read FOR SHARE so it cannot be removed between this check and the write.
    const enrolled = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "Enrollment" WHERE "studentId" = ${item.studentId} AND "classId" = ${item.classId} FOR SHARE`);
    if (enrolled.length === 0) return fail("LEARNER_LEFT_CLASS");

    const written = await tx.retentionScheduleItem.updateMany({
      where: { id: item.id, schoolId, classId: item.classId, completedAt: null, excusedAt: null },
      data: { excusedAt: now, excusedById: account.id, excuseReason: reason },
    });
    if (written.count !== 1) return fail("CONFLICT");

    await logAuditRequired({
      userId: account.id, schoolId, action: "retention.item.excused", resourceType: "RetentionScheduleItem", resourceId: item.id,
      details: { classId: item.classId, studentId: item.studentId, basis: decision.basis, reasonLength: reason.length },
    }, tx);
    return { ok: true, itemId: item.id, excusedAt: now.toISOString() } as const;
  });
}
