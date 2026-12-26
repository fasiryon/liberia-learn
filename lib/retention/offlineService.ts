import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { authorizeClassAccessWithClient } from "@/lib/authz/classAuthority";
import type { SessionUser } from "@/lib/auth";
import { logAuditRequired } from "@/lib/audit";
import { canonicalOfflineJson } from "@/lib/offline/syncProtocol";
import { decideLearningAction } from "@/lib/learning-authority/learningDecisionStore";
import { deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";
import { publishedRelease, publishedReleaseForLearner } from "@/lib/learning-authority/publishedReleases";
import { governedInventoryForRelease, resolveObjective } from "@/lib/learning-authority/governedInventoryRuntime";
import { loadSchoolCalendar } from "./calendar";
import { productionPlanResolver, retentionPlanHash, type PlanResolver } from "./planResolver";
import { isDretEnabled } from "./scheduleItems";
import { RETENTION_SCHEDULE_POLICY_ID } from "./schedulePolicy";
import { retentionReviewIdempotencyKey } from "./reviewTarget";
import { existingServerCompletion, retentionItemIdentity } from "./offlineServerProof";
import { parseRetentionSubmission, receiptMatchesSubmission, retentionSubmissionFingerprint, RETENTION_OFFLINE_VERSION, type RetentionReceipt, type RetentionSubmission } from "./offlineProtocol";
import type { CurrentRetentionItem, IssuedRetentionPackage, OfflineSubmissionRecord, OfflineViewer, RetentionIdentity } from "./offlineTypes";

export const OFFLINE_RETENTION_SOURCE = "dret-offline/1.0.0";
export const OFFLINE_RETENTION_AUTHORITY = "dret-offline-authority";
export const OFFLINE_PACKAGE_EVENT = "retention.offline.package.v1";
export const OFFLINE_SUBMISSION_EVENT = "retention.offline.submission.v1";
type Tx = Prisma.TransactionClient;
type Options = Readonly<{ db?: PrismaClient; now?: () => Date; planResolver?: PlanResolver }>;
type JournalRow = Readonly<{ id: string; eventType: string; source: string | null; actorType: string | null; actorId: string | null;
  actorRole: string | null; status: string; userId: string | null; schoolId: string | null; studentId: string | null;
  classId: string | null; targetId: string | null; metadata: unknown }>;
function fail(code: string, status = 409): never { throw Object.assign(new Error(code), { status }); }
const hash = (value: unknown) => createHash("sha256").update(canonicalOfflineJson(value)).digest("hex");
const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));
const object = (v: unknown): Record<string, unknown> | null => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unique = (e: unknown) => object(e)?.code === "P2002";
const time = (value: Date | string) => value instanceof Date ? value.toISOString() : value;
const identity = (row: CurrentRetentionItem): RetentionIdentity => ({
  id: row.id, schoolId: row.schoolId, studentId: row.studentId, classId: row.classId, scheduledWorkId: row.scheduledWorkId,
  contentId: row.contentId, packageId: row.packageId, packageVersion: row.packageVersion, packageHash: row.packageHash,
  taskId: row.taskId, objectiveId: row.objectiveId, component: row.component, required: row.required, policyId: row.policyId, delayDays: row.delayDays,
  anchorAt: time(row.anchorAt), minDueDate: row.minDueDate, firstDueOn: row.firstDueOn,
});
function enabled() { if (!isDretEnabled()) fail("retention_offline_unavailable", 404); }
async function account(tx: Tx, viewer: OfflineViewer) {
  const row = (await tx.$queryRaw<Array<{ id: string; role: string; schoolId: string | null }>>(Prisma.sql`
    SELECT "id", "role"::text AS "role", "schoolId" FROM "User" WHERE "id" = ${viewer.id} FOR SHARE`))[0];
  if (!row || row.id !== viewer.id || row.role !== "STUDENT" || viewer.role !== "STUDENT" || !row.schoolId || row.schoolId !== viewer.schoolId) fail("retention_offline_forbidden", 403);
  return row;
}
async function currentItem(tx: Tx, viewer: OfflineViewer, itemId: string, schoolId: string): Promise<CurrentRetentionItem | null> {
  const row = (await tx.$queryRaw<Array<CurrentRetentionItem>>(Prisma.sql`
    SELECT r.*, s."currentGrade", c."subject"::text AS "classSubject" FROM "RetentionScheduleItem" r
    JOIN "Student" s ON s."id" = r."studentId"
    JOIN "User" u ON u."id" = s."userId"
    JOIN "Class" c ON c."id" = r."classId"
    JOIN "ScheduledWork" w ON w."id" = r."scheduledWorkId"
    JOIN "Enrollment" e ON e."studentId" = s."id" AND e."classId" = c."id"
    WHERE r."id" = ${itemId} AND r."schoolId" = ${schoolId} AND u."id" = ${viewer.id}
      AND u."schoolId" = r."schoolId" AND c."schoolId" = r."schoolId" AND w."classId" = c."id"
    FOR SHARE OF r, s, u, c, w, e`))[0];
  return row ? { ...row, anchorAt: time(row.anchorAt) } : null;
}
async function authorizePackageScope(tx: Tx, viewer: OfflineViewer, pkg: IssuedRetentionPackage) {
  // An old package never grants a new school write after enrollment, user or
  // school authority is revoked. Refused transport keeps the local operation.
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT s."id" FROM "Student" s
    JOIN "User" u ON u."id" = s."userId"
    JOIN "Class" c ON c."id" = ${pkg.item.classId}
    JOIN "Enrollment" e ON e."studentId" = s."id" AND e."classId" = c."id"
    JOIN "ScheduledWork" w ON w."id" = ${pkg.item.scheduledWorkId} AND w."classId" = c."id"
    WHERE s."id" = ${pkg.item.studentId} AND u."id" = ${viewer.id}
      AND u."schoolId" = ${pkg.item.schoolId} AND c."schoolId" = ${pkg.item.schoolId}
    FOR SHARE OF s, u, c, e, w`);
  if (rows.length !== 1 || rows[0].id !== pkg.item.studentId) fail("retention_package_not_found", 404);
}
function trustedRow(row: JournalRow | null, type: string): boolean {
  return Boolean(row && row.eventType === type && row.source === OFFLINE_RETENTION_SOURCE && row.actorType === "system" &&
    row.actorId === OFFLINE_RETENTION_AUTHORITY && row.actorRole === "SYSTEM");
}
function packageFrom(row: JournalRow | null, viewer: OfflineViewer, deviceId: string): IssuedRetentionPackage {
  if (!trustedRow(row, OFFLINE_PACKAGE_EVENT) || row.userId !== viewer.id || row.status !== "issued") fail("retention_package_not_found", 404);
  const record = object(object(row.metadata)?.record);
  const pkg = record?.kind === "package" ? object(record.package) as unknown as IssuedRetentionPackage : null;
  if (!pkg || pkg.id !== row.id || pkg.contractVersion !== RETENTION_OFFLINE_VERSION || pkg.userId !== viewer.id || pkg.deviceId !== deviceId) fail("retention_package_not_found", 404);
  const { identity: stored, ...body } = pkg;
  if (stored !== `sha256:${hash(body)}` || row.status !== "issued" || row.schoolId !== pkg.item.schoolId ||
    row.studentId !== pkg.item.studentId || row.classId !== pkg.item.classId || row.targetId !== pkg.item.id) fail("retention_package_corrupt", 503);
  return pkg;
}
function submissionFrom(row: JournalRow | null, viewer: OfflineViewer, request: RetentionSubmission): RetentionReceipt {
  const record = object(object(row?.metadata)?.record) as unknown as OfflineSubmissionRecord;
  if (!trustedRow(row, OFFLINE_SUBMISSION_EVENT) || !record || record.kind !== "submission" || row.userId !== viewer.id ||
    record.userId !== viewer.id || record.deviceId !== request.deviceId || record.receipt.requestFingerprint !== retentionSubmissionFingerprint(request) ||
    row.status !== record.receipt.outcome || row.id !== record.receipt.receiptId || row.schoolId !== record.schoolId ||
    row.studentId !== record.studentId || row.classId !== record.classId || row.targetId !== record.receipt.retentionItemId ||
    !receiptMatchesSubmission(request, record.receipt)) fail("retention_operation_payload_conflict");
  return record.receipt;
}
function eventData(id: string, eventType: string, status: string, viewer: OfflineViewer, item: RetentionIdentity, now: Date, record: unknown) {
  return { id, eventType, source: OFFLINE_RETENTION_SOURCE, status, schoolId: item.schoolId, studentId: item.studentId,
    classId: item.classId, userId: viewer.id, actorType: "system", actorId: OFFLINE_RETENTION_AUTHORITY, actorRole: "SYSTEM",
    targetType: "RetentionScheduleItem", targetId: item.id, occurredAt: now, metadata: json({ record }) };
}

export async function issueOfflineRetentionPackage(viewer: OfflineViewer, value: unknown, options: Options = {}): Promise<IssuedRetentionPackage> {
  enabled();
  const input = object(value);
  if (!input || Object.keys(input).some(k => !["contractVersion", "issuanceOperationId", "retentionItemId", "deviceId"].includes(k)) ||
    input.contractVersion !== RETENTION_OFFLINE_VERSION || typeof input.issuanceOperationId !== "string" || !uuid.test(input.issuanceOperationId) ||
    typeof input.retentionItemId !== "string" || !input.retentionItemId.length || input.retentionItemId.length > 128 ||
    typeof input.deviceId !== "string" || !input.deviceId.length || input.deviceId.length > 128) fail("retention_package_request_invalid", 400);
  const itemId = input.retentionItemId as string, deviceId = input.deviceId as string, issuanceOperationId = input.issuanceOperationId as string;
  const db = options.db ?? prisma;
  const id = `dret-package-v1-${hash([viewer.id, deviceId, issuanceOperationId])}`;
  const prior = await db.learningEvent.findUnique({ where: { id } });
  const prepared = await db.$transaction(async tx => {
    const user = await account(tx, viewer);
    const row = await currentItem(tx, viewer, itemId, user.schoolId!);
    if (!row) fail("retention_item_not_found", 404);
    if (prior) {
      const pkg = packageFrom(prior, viewer, deviceId);
      if (pkg.item.id !== itemId || pkg.issuanceOperationId !== issuanceOperationId) fail("retention_package_request_conflict");
      return { existing: pkg } as const;
    }
    if (row.completedAt || row.excusedAt) fail("retention_item_unavailable");
    const plan = (options.planResolver ?? productionPlanResolver)(row.contentId);
    const release = publishedReleaseForLearner(row.currentGrade);
    const calendar = await loadSchoolCalendar(tx, row.schoolId);
    const task = plan?.tasks.find(t => t.taskId === row.taskId && t.objectiveId === row.objectiveId);
    if (!plan || retentionPlanHash(plan) !== plan.packageHash || plan.packageId !== row.packageId || plan.version !== row.packageVersion ||
      plan.packageHash !== row.packageHash || !task || task.delayDays !== row.delayDays || task.component !== row.component || task.required !== row.required || row.policyId !== RETENTION_SCHEDULE_POLICY_ID ||
      !release || row.classSubject !== release.subject || !calendar || calendar.terms.length === 0) fail("retention_offline_no_resource", 404);
    const resolution = resolveObjective(governedInventoryForRelease(release), row.objectiveId);
    if (resolution.status !== "GOVERNED" || !resolution.activities.length) fail("retention_offline_no_resource", 404);
    return { item: identity(row), release, calendar, activities: resolution.activities } as const;
  });
  if ("existing" in prepared) return prepared.existing;
  // Decision persistence uses its own transaction; never request a global
  // connection from inside the pool-1 package transaction.
  const result = await decideLearningAction({ schoolId: prepared.item.schoolId, studentId: prepared.item.studentId,
    studentUserId: viewer.id, release: prepared.release, idempotencyKey: retentionReviewIdempotencyKey(prepared.item, itemId),
    availableCandidateIds: prepared.activities.map(a => `${a.bindingId}:${a.evidenceType.toLowerCase()}`) });
  const activity = prepared.activities.find(a => a.activityId === result.decision.action?.itemId);
  const item = prepared.release.items.find(i => i.id === activity?.activityId && i.version === activity.activityVersion);
  const binding = prepared.release.bindings.find(b => b.id === activity?.bindingId && b.itemId === item?.id);
  const tool = prepared.release.toolPolicies.find(p => p.id === binding?.toolPolicyId);
  const policy = prepared.release.evidencePolicies.find(p => p.id === binding?.evidencePolicyId);
  if (result.decision.status !== "SELECTED" || result.decision.ontologyReleaseId !== prepared.release.id ||
    result.decision.ontologyReleaseIdentity !== deterministicReleaseIdentity(prepared.release) ||
    !activity || !item || !binding || !tool || !policy || binding.itemVersion !== item.version ||
    binding.conceptId !== activity.conceptId || binding.evidencePolicyId !== activity.evidencePolicyId ||
    binding.toolPolicyId !== activity.toolPolicyId) fail("retention_offline_no_resource", 404);
  const issuedAt = (options.now ?? (() => new Date()))();
  const body: Omit<IssuedRetentionPackage, "identity"> = {
    contractVersion: RETENTION_OFFLINE_VERSION, id, issuanceOperationId, issuedAt: issuedAt.toISOString(), userId: viewer.id, deviceId,
    item: prepared.item, calendar: prepared.calendar, calendarIdentity: `sha256:${hash(prepared.calendar)}`,
    releaseId: prepared.release.id, releaseIdentity: deterministicReleaseIdentity(prepared.release), decisionId: result.decision.id,
    grade: prepared.release.grade, subject: prepared.release.subject, activityContext: item.context,
    conceptLabel: prepared.release.concepts.find(c => c.id === activity.conceptId)?.label ?? "Review",
    learnerStateRevision: result.decision.learnerStateRevision,
    bindingId: binding.id, conceptId: activity.conceptId, activityId: item.id, activityVersion: item.version,
    evidencePolicyVersion: policy.version, toolPolicyVersion: tool.version,
    learnerItem: { id: item.id, version: item.version, prompt: item.prompt, options: [...item.options] },
    toolPolicy: { id: tool.id, version: tool.version, context: tool.context, allowed: [...tool.allowed], prohibited: [...tool.prohibited], accommodationOverrideRoles: [...tool.accommodationOverrideRoles] },
  };
  const pkg: IssuedRetentionPackage = { ...body, identity: `sha256:${hash(body)}` };
  try {
    return await db.$transaction(async tx => {
      await account(tx, viewer);
      const row = await currentItem(tx, viewer, itemId, pkg.item.schoolId);
      const calendar = await loadSchoolCalendar(tx, pkg.item.schoolId);
      if (!row || row.completedAt || row.excusedAt || row.currentGrade !== pkg.grade || row.classSubject !== pkg.subject || retentionItemIdentity(row) !== retentionItemIdentity(pkg.item) ||
        !calendar || `sha256:${hash(calendar)}` !== pkg.calendarIdentity) fail("retention_package_authority_changed");
      const existing = await tx.learningEvent.findUnique({ where: { id } });
      if (existing) {
        const stored = packageFrom(existing, viewer, deviceId);
        if (stored.item.id !== itemId) fail("retention_package_request_conflict");
        return stored;
      }
      await tx.learningEvent.create({ data: eventData(id, OFFLINE_PACKAGE_EVENT, "issued", viewer, pkg.item, issuedAt, { kind: "package", package: pkg }) });
      await logAuditRequired({ userId: viewer.id, schoolId: pkg.item.schoolId, action: "retention.offline.package.issued",
        resourceType: "RetentionScheduleItem", resourceId: pkg.item.id, details: { packageId: id, identity: pkg.identity } }, tx);
      return pkg;
    });
  } catch (error) {
    if (!unique(error)) throw error;
    const existing = packageFrom(await db.learningEvent.findUnique({ where: { id } }), viewer, deviceId);
    if (existing.item.id !== itemId) fail("retention_package_request_conflict");
    return existing;
  }
}

export async function synchronizeOfflineRetentionSubmission(viewer: OfflineViewer, value: unknown, options: Options = {}): Promise<RetentionReceipt> {
  enabled();
  let request: RetentionSubmission;
  try { request = parseRetentionSubmission(value); } catch { fail("retention_offline_request_invalid", 400); }
  const db = options.db ?? prisma;
  const id = `dret-receipt-v1-${hash([viewer.id, request.deviceId, request.operationId])}`;
  const now = (options.now ?? (() => new Date()))();
  try {
    return await db.$transaction(async tx => {
      await account(tx, viewer);
      const pkg = packageFrom(await tx.learningEvent.findUnique({ where: { id: request.packageId } }), viewer, request.deviceId);
      if (pkg.identity !== request.packageIdentity) fail("retention_package_identity_conflict");
      await authorizePackageScope(tx, viewer, pkg);
      const prior = await tx.learningEvent.findUnique({ where: { id } });
      if (prior) return submissionFrom(prior, viewer, request);
      if (request.answerIndex >= pkg.learnerItem.options.length) fail("retention_answer_invalid", 400);
      const row = await currentItem(tx, viewer, pkg.item.id, pkg.item.schoolId);
      let reason = "TIMING_UNVERIFIED";
      if (!row) reason = "ITEM_UNAVAILABLE";
      else if (retentionItemIdentity(row) !== retentionItemIdentity(pkg.item) || row.classSubject !== pkg.subject) reason = "REFERENCE_CHANGED";
      else if (row.excusedAt) reason = "ITEM_UNAVAILABLE";
      const release = publishedRelease(pkg.releaseId);
      if (!release || deterministicReleaseIdentity(release) !== pkg.releaseIdentity) reason = "RESOURCE_CHANGED";
      const event = row?.completedEvidenceId ? await tx.learningEvent.findUnique({ where: { id: row.completedEvidenceId } }) : null;
      const proof = reason === "TIMING_UNVERIFIED" ? existingServerCompletion(pkg, request.answerIndex, row, event, now) : null;
      // This journal writes no academic claim or mastery event. Only existing
      // exact server-confirmed credit can be acknowledged; all else is pending.
      const receipt: RetentionReceipt = {
        contractVersion: RETENTION_OFFLINE_VERSION, operationId: request.operationId, packageId: pkg.id, packageIdentity: pkg.identity,
        requestFingerprint: retentionSubmissionFingerprint(request), receiptId: id, retentionItemId: pkg.item.id,
        outcome: proof ? "RETENTION_RECORDED" : "PENDING_VERIFICATION", reason: proof ? "EXISTING_SERVER_COMPLETION" : reason,
        packageIssuedAt: pkg.issuedAt, serverReceivedAt: now.toISOString(), clientClaimedCompletedAt: request.clientClaimedCompletedAt,
        verifiedCompletedAt: proof?.verifiedCompletedAt ?? null, evidenceId: proof?.evidenceId ?? null, retentionCredit: Boolean(proof),
      };
      const record: OfflineSubmissionRecord = { kind: "submission", userId: viewer.id, schoolId: pkg.item.schoolId,
        studentId: pkg.item.studentId, classId: pkg.item.classId, deviceId: pkg.deviceId, answerIndex: request.answerIndex, receipt };
      await tx.learningEvent.create({ data: { ...eventData(id, OFFLINE_SUBMISSION_EVENT, receipt.outcome, viewer, pkg.item, now, record),
        syncReceivedAt: now, clientEventId: request.operationId } });
      await logAuditRequired({ userId: viewer.id, schoolId: pkg.item.schoolId, action: "retention.offline.submission.recorded",
        resourceType: "RetentionScheduleItem", resourceId: pkg.item.id,
        details: { receiptId: id, packageId: pkg.id, outcome: receipt.outcome, reason: receipt.reason, retentionCredit: receipt.retentionCredit } }, tx);
      return receipt;
    });
  } catch (error) {
    if (!unique(error)) throw error;
    return db.$transaction(async tx => {
      await account(tx, viewer);
      const pkg = packageFrom(await tx.learningEvent.findUnique({ where: { id: request.packageId } }), viewer, request.deviceId);
      if (pkg.identity !== request.packageIdentity) fail("retention_package_identity_conflict");
      await authorizePackageScope(tx, viewer, pkg);
      return submissionFrom(await tx.learningEvent.findUnique({ where: { id } }), viewer, request);
    });
  }
}

export async function ownOfflineRetentionReceipts(viewer: OfflineViewer, db: PrismaClient = prisma): Promise<RetentionReceipt[]> {
  enabled();
  return db.$transaction(async tx => {
    await account(tx, viewer);
    const rows = await tx.learningEvent.findMany({ where: { userId: viewer.id, eventType: OFFLINE_SUBMISSION_EVENT,
      source: OFFLINE_RETENTION_SOURCE, actorId: OFFLINE_RETENTION_AUTHORITY, actorRole: "SYSTEM" }, orderBy: [{ occurredAt: "desc" }, { id: "desc" }] });
    return rows.flatMap(row => {
      const record = object(object(row.metadata)?.record) as unknown as OfflineSubmissionRecord;
      if (!record || record.kind !== "submission" || record.userId !== viewer.id) fail("retention_submission_corrupt", 503);
      const request: RetentionSubmission = { contractVersion: RETENTION_OFFLINE_VERSION, operationId: record.receipt.operationId,
        packageId: record.receipt.packageId, packageIdentity: record.receipt.packageIdentity, deviceId: record.deviceId,
        answerIndex: record.answerIndex, clientClaimedCompletedAt: record.receipt.clientClaimedCompletedAt };
      return [submissionFrom(row, viewer, request)];
    });
  });
}

/** Instructional read only. It grants no verification, exception or credit
 * power: those authorities remain a Phase 2 owner policy decision. */
export async function pendingOfflineRetentionForClass(viewer: OfflineViewer, classId: string, db: PrismaClient = prisma) {
  enabled();
  if (!classId || classId.length > 128) fail("retention_class_not_found", 404);
  return db.$transaction(async tx => {
    const user = (await tx.$queryRaw<Array<{ id: string; role: string; schoolId: string | null }>>(Prisma.sql`
      SELECT "id", "role"::text AS "role", "schoolId" FROM "User" WHERE "id" = ${viewer.id} FOR SHARE`))[0];
    if (!user || user.id !== viewer.id || !["TEACHER", "ADMIN"].includes(user.role) || user.role !== viewer.role ||
      !user.schoolId || user.schoolId !== viewer.schoolId) fail("retention_offline_forbidden", 403);
    const cls = (await tx.$queryRaw<Array<{ subject: string }>>(Prisma.sql`
      SELECT "subject"::text AS "subject" FROM "Class" WHERE "id" = ${classId} AND "schoolId" = ${user.schoolId} FOR SHARE`))[0];
    if (!cls) fail("retention_class_not_found", 404);
    const decision = await authorizeClassAccessWithClient(tx, { id: user.id, role: user.role as SessionUser["role"], schoolId: user.schoolId },
      { classId, fn: "class.read.learning", subject: String(cls.subject) });
    if (!decision.allowed) fail("retention_class_not_found", 404);
    const rows = await tx.learningEvent.findMany({ where: { schoolId: user.schoolId, classId, source: OFFLINE_RETENTION_SOURCE,
      eventType: OFFLINE_SUBMISSION_EVENT, actorType: "system", actorId: OFFLINE_RETENTION_AUTHORITY,
      actorRole: "SYSTEM", status: "PENDING_VERIFICATION" }, orderBy: [{ occurredAt: "asc" }, { id: "asc" }] });
    // A receipt remains in the journal after a transfer or a final decision.
    // Only open items for current class members belong in the teacher queue.
    const open = await tx.retentionScheduleItem.findMany({
      where: { schoolId: user.schoolId, classId, completedAt: null, excusedAt: null,
        student: { deletedAt: null, user: { schoolId: user.schoolId }, enrollments: { some: { classId } } } },
      select: { id: true, studentId: true },
    });
    const current = new Map(open.map(item => [item.id, item.studentId]));
    const pending = [];
    for (const row of rows) {
      const record = object(object(row.metadata)?.record) as unknown as OfflineSubmissionRecord;
      if (!record || record.kind !== "submission" || record.schoolId !== user.schoolId || record.classId !== classId) fail("retention_submission_corrupt", 503);
      const request: RetentionSubmission = { contractVersion: RETENTION_OFFLINE_VERSION, operationId: record.receipt.operationId,
        packageId: record.receipt.packageId, packageIdentity: record.receipt.packageIdentity, deviceId: record.deviceId,
        answerIndex: record.answerIndex, clientClaimedCompletedAt: record.receipt.clientClaimedCompletedAt };
      const receipt = submissionFrom(row, { id: record.userId, role: "STUDENT", schoolId: record.schoolId }, request);
      if (current.get(receipt.retentionItemId) !== record.studentId) continue;
      if (decision.basis === "SUBJECT_ASSIGNMENT") {
        const pkg = packageFrom(await tx.learningEvent.findUnique({ where: { id: receipt.packageId } }),
          { id: record.userId, role: "STUDENT", schoolId: record.schoolId }, record.deviceId);
        if (pkg.subject !== String(cls.subject)) continue;
      }
      pending.push({ studentId: record.studentId, receipt, answerIndex: record.answerIndex });
    }
    return pending;
  });
}
