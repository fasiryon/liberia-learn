import type { CurrentRetentionItem, IssuedRetentionPackage, RetentionIdentity } from "./offlineTypes";

export function retentionItemIdentity(item: RetentionIdentity): string {
  return JSON.stringify([item.id, item.schoolId, item.studentId, item.classId, item.scheduledWorkId,
    item.contentId, item.packageId, item.packageVersion, item.packageHash, item.taskId, item.objectiveId,
    item.component, item.required, item.policyId, item.delayDays, item.anchorAt, item.minDueDate, item.firstDueOn]);
}
type ProofPackage = Pick<IssuedRetentionPackage, "item" | "userId" | "issuedAt" | "decisionId" | "releaseId" | "releaseIdentity" |
  "activityId" | "activityVersion" | "conceptId" | "bindingId" | "evidencePolicyVersion" | "toolPolicyVersion">;
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const time = (value: unknown) => value instanceof Date ? Number.isFinite(value.getTime()) ? value.toISOString() : null : typeof value === "string" && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;

/** Recognizes an ALREADY committed exact-item credit. It never writes a claim,
 * scores a response, infers capture from receipt, or upgrades old weak records. */
export function existingServerCompletion(issued: ProofPackage, answerIndex: number, item: CurrentRetentionItem | null,
  rawEvent: unknown, now: Date): Readonly<{ evidenceId: string; verifiedCompletedAt: string }> | null {
  const row = object(rawEvent);
  if (!item || !row || retentionItemIdentity(item) !== retentionItemIdentity(issued.item) || item.excusedAt ||
    !item.completedAt || !item.completedEvidenceId || item.timeliness !== "ON_TIME" || !item.dueOnAtCompletion || !item.lastGraceDayAtCompletion ||
    row.id !== item.completedEvidenceId || row.eventType !== "learning.canonical.mastery_update.v1" ||
    row.source !== "governed-learning-authority" || row.actorType !== "system" || row.actorId !== "governed-learning-authority" ||
    row.actorRole !== "SYSTEM" || row.status !== "accepted" || row.userId !== issued.userId ||
    row.schoolId !== issued.item.schoolId || row.studentId !== issued.item.studentId) return null;
  const metadata = object(row.metadata);
  const evidence = object(metadata?.canonicalEvent);
  const proof = object(metadata?.serverTimeProof);
  const scope = object(evidence?.scope);
  const completed = time(item.completedAt);
  if (!evidence || !proof || !scope || !completed || time(row.occurredAt) !== completed || evidence.occurredAt !== completed ||
    completed < issued.issuedAt || Date.parse(completed) > now.getTime() ||
    proof.source !== "/api/student/learning-authority/next-action" || proof.observedAt !== completed || proof.decisionId !== issued.decisionId ||
    evidence.type !== "GOVERNED_EVIDENCE" || evidence.schemaVersion !== 1 || evidence.evidenceId !== row.id ||
    evidence.authority !== "SERVER_GOVERNED_EVIDENCE_GATEWAY" || evidence.serverScored !== true ||
    evidence.admissionDecision !== "ACCEPTED" || evidence.retentionProbe !== true || evidence.selectedAnswerIndex !== answerIndex ||
    evidence.independenceKey !== issued.decisionId || evidence.itemId !== issued.activityId || evidence.itemVersion !== issued.activityVersion ||
    evidence.bindingId !== issued.bindingId || evidence.evidencePolicyVersion !== issued.evidencePolicyVersion ||
    evidence.toolPolicyVersion !== issued.toolPolicyVersion || scope.schoolId !== issued.item.schoolId ||
    scope.studentId !== issued.item.studentId || scope.studentUserId !== issued.userId || scope.conceptId !== issued.conceptId ||
    scope.ontologyReleaseId !== issued.releaseId || scope.ontologyReleaseIdentity !== issued.releaseIdentity) return null;
  return { evidenceId: item.completedEvidenceId, verifiedCompletedAt: completed };
}
