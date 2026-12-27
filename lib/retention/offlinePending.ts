import type { PrismaClient } from "@prisma/client";
import { receiptMatchesSubmission, RETENTION_OFFLINE_VERSION, type RetentionSubmission } from "./offlineProtocol";
import type { OfflineSubmissionRecord } from "./offlineTypes";

/** Read projection only. No dates, official facts, scores or academic writes
 * are changed by a pending-verification overlay. */
export async function pendingVerificationItemIds(db: Pick<PrismaClient, "learningEvent">, scope: Readonly<{ schoolId: string; studentId: string }>): Promise<ReadonlySet<string>> {
  const rows = await db.learningEvent.findMany({ where: { schoolId: scope.schoolId, studentId: scope.studentId,
    eventType: "retention.offline.submission.v1", source: RETENTION_OFFLINE_VERSION, actorType: "system",
    actorId: "dret-offline-authority", actorRole: "SYSTEM", status: "PENDING_VERIFICATION" } });
  const result = new Set<string>();
  for (const row of rows) {
    const record = (row.metadata as unknown as { record?: OfflineSubmissionRecord } | null)?.record;
    if (!record || record.kind !== "submission" || record.userId !== row.userId || record.schoolId !== scope.schoolId ||
      record.studentId !== scope.studentId || record.classId !== row.classId || row.targetId !== record.receipt.retentionItemId ||
      record.receipt.receiptId !== row.id || record.receipt.outcome !== "PENDING_VERIFICATION") throw new Error("retention_pending_projection_invalid");
    const request: RetentionSubmission = { contractVersion: RETENTION_OFFLINE_VERSION, operationId: record.receipt.operationId,
      packageId: record.receipt.packageId, packageIdentity: record.receipt.packageIdentity, deviceId: record.deviceId,
      answerIndex: record.answerIndex, clientClaimedCompletedAt: record.receipt.clientClaimedCompletedAt };
    if (!receiptMatchesSubmission(request, record.receipt)) throw new Error("retention_pending_projection_invalid");
    result.add(record.receipt.retentionItemId);
  }
  return result;
}
