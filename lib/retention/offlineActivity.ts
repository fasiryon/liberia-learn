"use client";
import type { GovernedLearningAction } from "@/components/student/learn/learnPresentation";
import { cachedRetentionPackage, retentionIssuanceOperation, saveRetentionPackage, type RetentionPartition } from "./offlineOutbox";
import { RETENTION_OFFLINE_VERSION } from "./offlineProtocol";
import type { IssuedRetentionPackage } from "./offlineTypes";

export function retentionOperationId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const h = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function packageMatchesAction(pkg: IssuedRetentionPackage | null, scope: RetentionPartition, itemId: string, action: GovernedLearningAction): pkg is IssuedRetentionPackage {
  return Boolean(pkg && pkg.contractVersion === RETENTION_OFFLINE_VERSION && pkg.userId === scope.userId && pkg.deviceId === scope.deviceId &&
    pkg.item.schoolId === scope.schoolId && pkg.item.id === itemId && pkg.decisionId === action.decisionId &&
    pkg.activityId === action.item.id && pkg.activityVersion === action.item.version && pkg.releaseId === action.releaseId && pkg.releaseIdentity === action.releaseIdentity);
}
export async function prepareRetentionPackage(scope: RetentionPartition, itemId: string, action: GovernedLearningAction): Promise<IssuedRetentionPackage | null> {
  const stored = await cachedRetentionPackage(scope, itemId);
  if (packageMatchesAction(stored, scope, itemId, action)) return stored;
  const issuanceOperationId = await retentionIssuanceOperation(scope, itemId, action.decisionId, retentionOperationId());
  const response = await fetch("/api/student/retention/offline/packages", { method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contractVersion: RETENTION_OFFLINE_VERSION, issuanceOperationId, retentionItemId: itemId, deviceId: scope.deviceId }) });
  if (!response.ok || response.redirected) return null;
  const pkg = await response.json() as IssuedRetentionPackage;
  if (!packageMatchesAction(pkg, scope, itemId, action)) throw new Error("retention_package_action_mismatch");
  return saveRetentionPackage(scope, pkg);
}
/** The durable package itself is sufficient for learner-safe presentation
 * after a cache update. It is still not an offline credit or scoring seal. */
export function retentionPackageAction(pkg: IssuedRetentionPackage): GovernedLearningAction {
  return { available: true, decisionId: pkg.decisionId, sessionId: pkg.decisionId, releaseId: pkg.releaseId,
    releaseIdentity: pkg.releaseIdentity, learnerStateRevision: pkg.learnerStateRevision, grade: pkg.grade, subject: pkg.subject,
    conceptLabel: pkg.conceptLabel, action: { kind: pkg.activityContext, reason: "Review from an earlier lesson." },
    item: { ...pkg.learnerItem, options: [...pkg.learnerItem.options] },
    toolPolicy: { allowed: [...pkg.toolPolicy.allowed as string[]], prohibited: [...pkg.toolPolicy.prohibited as string[]] }, lessonHref: null };
}
