/**
 * School-admin management of the school's authoritative scheduling configuration (CoS P2-2, owner 12-15: "admins
 * manage their school's config"). Same store and schema the timetable service and school-day delivery read
 * (schoolRotation.ts): no second copy.
 *
 * - Tenant scope: the caller resolves the school with resolveAdminSchoolScope; the config's schoolId must equal it,
 *   and every rotation class must be a class OF THAT SCHOOL (a rotation cannot name another tenant's class).
 * - One active row: the write deactivates any other active rows for the key (heals an ambiguous state) and upserts
 *   the canonical row, inside one transaction (all statements on tx: safe at connection_limit=1, FD-1).
 * - Audit is REQUIRED and in the same transaction: no change without its record. A change makes pilot approvals bound
 *   to the previous configuration stale (pilotApprovalBinding covers it); the audit says so.
 */
import { createHash } from "crypto";
import { logAuditRequired } from "@/lib/audit";
import { SCHOOL_ROTATION_POLICY_KEY, readSchoolSchedule, schoolRotationConfigSchema, type ScheduleRead } from "@/lib/timetable/schoolRotation";

export const scheduleConfigId = (schoolId: string) => `${schoolId}-timetable-rotation`;
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

type Tx = {
  policyConfig: { findMany(a: any): Promise<Array<{ id: string; config: unknown }>>; updateMany(a: any): Promise<unknown>; upsert(a: any): Promise<unknown> };
  class: { findMany(a: any): Promise<Array<{ id: string }>> };
  auditLog: { create(a: any): PromiseLike<unknown> };
};
type AdminDb = { policyConfig: any; $transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> };

export class ScheduleConfigError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export async function readScheduleForAdmin(db: { policyConfig: any }, schoolId: string): Promise<ScheduleRead> {
  return readSchoolSchedule(db, schoolId);
}

export async function writeScheduleForAdmin(db: AdminDb, input: { schoolId: string; actorId: string; config: unknown; traceId: string }) {
  const parsed = schoolRotationConfigSchema.safeParse(input.config);
  if (!parsed.success) throw new ScheduleConfigError("invalid_schedule_config");
  const config = parsed.data;
  if (config.schoolId !== input.schoolId) throw new ScheduleConfigError("Forbidden", 403);
  const classIds = [...new Set(config.rotations.flatMap((r) => r.classIds))];
  return db.$transaction(async (tx) => {
    if (classIds.length) {
      const own = await tx.class.findMany({ where: { id: { in: classIds }, schoolId: input.schoolId }, select: { id: true } });
      if (own.length !== classIds.length) throw new ScheduleConfigError("rotation_class_outside_school", 403);
    }
    const previous = await tx.policyConfig.findMany({ where: { policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId: input.schoolId, isActive: true }, select: { id: true, config: true } });
    // Hash the prior state before any write, in the SAME canonical form as configSha256 (schema-parsed: jsonb reorders
    // keys, so the raw column would never match). Audit N.previousSha256 === audit N-1.configSha256 (CoS P2-A).
    const priorParsed = previous.length === 1 ? schoolRotationConfigSchema.safeParse(previous[0].config) : null;
    const previousSha256 = priorParsed?.success ? digest(priorParsed.data) : null, previousActiveCount = previous.length;
    const previousUnreadable = previous.length > 1 || (priorParsed !== null && !priorParsed.success);
    const id = scheduleConfigId(input.schoolId);
    await tx.policyConfig.updateMany({ where: { policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId: input.schoolId, isActive: true, id: { not: id } }, data: { isActive: false, updatedById: input.actorId } });
    await tx.policyConfig.upsert({ where: { id },
      update: { isActive: true, config, updatedById: input.actorId },
      create: { id, policyKey: SCHOOL_ROTATION_POLICY_KEY, scope: "SCHOOL", schoolId: input.schoolId, isActive: true, config, createdById: input.actorId } });
    await logAuditRequired({ userId: input.actorId, schoolId: input.schoolId, action: "admin.timetable.schedule_config.updated",
      resourceType: "policy_config", resourceId: id, traceId: input.traceId,
      details: { scheduleModel: config.scheduleModel, rotationCount: config.rotations.length, classCount: classIds.length,
        closureCount: config.closures?.length ?? 0,
        previousActiveCount, previousSha256, previousUnreadable,
        configSha256: digest(config), pilotApprovalsBoundToPreviousConfigAreStale: true } }, tx);
    return config;
  });
}
