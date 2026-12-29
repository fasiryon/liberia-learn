/**
 * Governed SchoolClosure writes (founder REVISE 2026-11-15, gate 3 item 4). Official closure dates are never changed
 * silently: the database makes closure rows immutable (trigger SchoolClosure_immutable) and requires an explicit basis
 * to delete one. Every change here runs in ONE transaction:
 *   the account row is re-read FOR SHARE (it must still be an ADMIN of the same school, so a revocation that commits
 *   first is seen) -> the change -> a REQUIRED audit row (an audit failure rolls the change back).
 * A correction is remove + create in the same transaction (two audit rows); there is no in-place update.
 * Library only: the staff-facing form remains the recorded pilot prerequisite (gate 6, ruling 4).
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { logAuditRequired } from "@/lib/audit";
import { isRealLocalDate } from "./schedulePolicy";

export const MAX_CLOSURE_REASON = 500;
type Viewer = Readonly<{ id: string; role: string; schoolId: string | null | undefined }>;
type Tx = Pick<PrismaClient, "$queryRaw" | "schoolClosure">;
type Db = Pick<PrismaClient, "$transaction">;
export type ClosureResult =
  | Readonly<{ ok: true; closureId: string; date: string }>
  | Readonly<{ ok: false; code: "FORBIDDEN" | "INVALID_DATE" | "INVALID_REASON" | "NOT_FOUND" | "ALREADY_EXISTS" }>;
const fail = (code: Extract<ClosureResult, { ok: false }>["code"]): ClosureResult => ({ ok: false, code });
const reasonOf = (r: unknown) => (typeof r === "string" ? r.trim() : "");
const validReason = (r: string) => r.length > 0 && r.length <= MAX_CLOSURE_REASON;
const isUniqueViolation = (e: unknown) => typeof e === "object" && e !== null && (e as { code?: string }).code === "P2002";

/** The live account must still be an ADMIN of the viewer's school (read FOR SHARE inside the transaction). */
async function liveAdminSchool(tx: Tx, viewer: Viewer): Promise<string | null> {
  if (!viewer.schoolId || !viewer.id) return null;
  const row = (await tx.$queryRaw<Array<{ role: string; schoolId: string | null }>>(Prisma.sql`
    SELECT "role"::text AS "role", "schoolId" FROM "User" WHERE "id" = ${viewer.id} FOR SHARE`))[0];
  return row && row.role === "ADMIN" && row.schoolId === viewer.schoolId ? row.schoolId : null;
}

async function insertClosure(tx: Tx, viewer: Viewer, schoolId: string, date: string, reason: string) {
  const created = await tx.schoolClosure.create({ data: { schoolId, date, reason, createdById: viewer.id } });
  await logAuditRequired({ userId: viewer.id, schoolId, action: "retention.closure.created", resourceType: "SchoolClosure",
    resourceId: created.id, details: { date, reasonLength: reason.length } }, tx as never);
  return created.id;
}

async function deleteClosure(tx: Tx, viewer: Viewer, schoolId: string, closureId: string, reason: string) {
  // Atlas R3 return: lock the closure first. A concurrent correction waits here and, once the winner commits, finds no row:
  // it returns NOT_FOUND before writing any removal audit or replacement.
  const found = (await tx.$queryRaw<Array<{ id: string; schoolId: string; date: string }>>(Prisma.sql`
    SELECT "id", "schoolId", "date" FROM "SchoolClosure" WHERE "id" = ${closureId} AND "schoolId" = ${schoolId} FOR UPDATE`))[0];
  if (!found) return null;
  // founder gate-3 R2: the database deletes only after this transaction holds the ADMIN's audit row for this closure
  await logAuditRequired({ userId: viewer.id, schoolId, action: "retention.closure.removed", resourceType: "SchoolClosure",
    resourceId: found.id, details: { date: found.date, reasonLength: reason.length, basis: "CLOSURE_CORRECTION" } }, tx as never);
  await tx.$queryRaw(Prisma.sql`SELECT set_config('liberialearn.retention_delete_basis', ${"CLOSURE_CORRECTION"}, true)`);
  const { count } = await tx.schoolClosure.deleteMany({ where: { id: found.id, schoolId } });
  if (count !== 1) throw new Error("retention_closure_remove_conflict"); // unreachable under the lock; never a false removal audit
  return found;
}

export async function createSchoolClosure(db: Db, viewer: Viewer, input: Readonly<{ date: string; reason: string }>): Promise<ClosureResult> {
  const reason = reasonOf(input.reason);
  if (!isRealLocalDate(input.date)) return fail("INVALID_DATE");
  if (!validReason(reason)) return fail("INVALID_REASON");
  try {
    return await db.$transaction(async (raw) => {
      const tx = raw as unknown as Tx;
      const schoolId = await liveAdminSchool(tx, viewer);
      if (!schoolId) return fail("FORBIDDEN");
      return { ok: true, closureId: await insertClosure(tx, viewer, schoolId, input.date, reason), date: input.date } as const;
    });
  } catch (error) { if (isUniqueViolation(error)) return fail("ALREADY_EXISTS"); throw error; }
}

export async function removeSchoolClosure(db: Db, viewer: Viewer, input: Readonly<{ closureId: string; reason: string }>): Promise<ClosureResult> {
  const reason = reasonOf(input.reason);
  if (!validReason(reason)) return fail("INVALID_REASON");
  return db.$transaction(async (raw) => {
    const tx = raw as unknown as Tx;
    const schoolId = await liveAdminSchool(tx, viewer);
    if (!schoolId) return fail("FORBIDDEN");
    const removed = await deleteClosure(tx, viewer, schoolId, input.closureId, reason);
    return removed ? ({ ok: true, closureId: removed.id, date: removed.date } as const) : fail("NOT_FOUND");
  });
}

/** Correct an official closure date: remove + create in one transaction, both audited. Never an in-place update. */
export async function correctSchoolClosure(db: Db, viewer: Viewer, input: Readonly<{ closureId: string; date: string; reason: string }>): Promise<ClosureResult> {
  const reason = reasonOf(input.reason);
  if (!isRealLocalDate(input.date)) return fail("INVALID_DATE");
  if (!validReason(reason)) return fail("INVALID_REASON");
  try {
    return await db.$transaction(async (raw) => {
      const tx = raw as unknown as Tx;
      const schoolId = await liveAdminSchool(tx, viewer);
      if (!schoolId) return fail("FORBIDDEN");
      const removed = await deleteClosure(tx, viewer, schoolId, input.closureId, reason);
      if (!removed) return fail("NOT_FOUND");
      return { ok: true, closureId: await insertClosure(tx, viewer, schoolId, input.date, reason), date: input.date } as const;
    });
  } catch (error) { if (isUniqueViolation(error)) return fail("ALREADY_EXISTS"); throw error; }
}
