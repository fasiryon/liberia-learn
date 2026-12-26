import type { RetentionReceipt } from "./offlineProtocol";
import type { SchoolCalendar } from "./schedulePolicy";

export type OfflineViewer = Readonly<{ id: string; role: string; schoolId?: string | null }>;
export type RetentionIdentity = Readonly<{
  id: string; schoolId: string; studentId: string; classId: string; scheduledWorkId: string;
  contentId: string; packageId: string; packageVersion: string; packageHash: string; taskId: string;
  objectiveId: string; component: string; required: boolean; policyId: string; delayDays: number; anchorAt: string; minDueDate: string; firstDueOn: string | null;
}>;
export type IssuedRetentionPackage = Readonly<{
  contractVersion: "dret-offline/1.0.0";
  id: string; identity: string; issuanceOperationId: string; issuedAt: string;
  userId: string; deviceId: string; item: RetentionIdentity;
  calendar: SchoolCalendar; calendarIdentity: string;
  releaseId: string; releaseIdentity: string; decisionId: string; bindingId: string; conceptId: string;
  grade: number; subject: string; activityContext: "DIAGNOSTIC" | "PRACTICE"; conceptLabel: string; learnerStateRevision: string;
  activityId: string; activityVersion: string; evidencePolicyVersion: string; toolPolicyVersion: string;
  learnerItem: Readonly<{ id: string; version: string; prompt: string; options: readonly string[] }>;
  toolPolicy: Readonly<Record<string, unknown>>;
}>;
export type OfflineSubmissionRecord = Readonly<{
  kind: "submission";
  userId: string; schoolId: string; studentId: string; classId: string; deviceId: string;
  receipt: RetentionReceipt;
  answerIndex: number;
}>;

export type CurrentRetentionItem = RetentionIdentity & Readonly<{
  completedAt: Date | null; completedEvidenceId: string | null; excusedAt: Date | null;
  dueOnAtCompletion: string | null; lastGraceDayAtCompletion: string | null; timeliness: string | null;
  currentGrade: number;
  classSubject: string;
}>;
