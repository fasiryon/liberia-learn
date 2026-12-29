import { expect, it } from "vitest";
import { existingServerCompletion } from "@/lib/retention/offlineServerProof";

// Minimal shape fixtures; all source/pin/time/authority fields are explicit.
const item = { id: "retention-1", schoolId: "school-1", studentId: "student-1", classId: "class-1", scheduledWorkId: "work-1",
  contentId: "content-1", packageId: "plan-1", packageVersion: "1", packageHash: "sha256:plan", taskId: "task-1",
  objectiveId: "objective-1", component: "RETENTION_REVIEW", required: true, policyId: "retention-schedule/1.0.0", delayDays: 7,
  anchorAt: "2026-11-01T12:00:00.000Z", minDueDate: "2026-11-08", firstDueOn: "2026-11-08" };
const issued = { item, userId: "user-1", issuedAt: "2026-11-08T10:00:00.000Z", decisionId: "decision-1",
  releaseId: "release-1", releaseIdentity: "release-identity", activityId: "activity-1", activityVersion: "1",
  conceptId: "concept-1", bindingId: "binding-1", evidencePolicyVersion: "evidence-1", toolPolicyVersion: "tools-1" };
const occurredAt = "2026-11-08T12:00:00.000Z";
const current = { ...item, completedAt: new Date(occurredAt), completedEvidenceId: "evidence-1", excusedAt: null,
  dueOnAtCompletion: "2026-11-08", lastGraceDayAtCompletion: "2026-11-10", timeliness: "ON_TIME", currentGrade: 4, classSubject: "MATH" };
const canonicalEvent = { type: "GOVERNED_EVIDENCE", authority: "SERVER_GOVERNED_EVIDENCE_GATEWAY", schemaVersion: 1,
  evidenceId: "evidence-1", serverScored: true, admissionDecision: "ACCEPTED", retentionProbe: true,
  scope: { schoolId: "school-1", studentId: "student-1", studentUserId: "user-1", conceptId: "concept-1",
    ontologyReleaseId: "release-1", ontologyReleaseIdentity: "release-identity" },
  itemId: "activity-1", itemVersion: "1", bindingId: "binding-1", evidencePolicyVersion: "evidence-1", toolPolicyVersion: "tools-1",
  independenceKey: "decision-1", selectedAnswerIndex: 1, occurredAt };
const proof = (metadata = {}) => ({ id: "evidence-1", eventType: "learning.canonical.mastery_update.v1", source: "governed-learning-authority",
  actorType: "system", actorId: "governed-learning-authority", actorRole: "SYSTEM", status: "accepted",
  schoolId: "school-1", studentId: "student-1", userId: "user-1", occurredAt: new Date(occurredAt),
  metadata: { canonicalEvent, serverTimeProof: { source: "/api/student/learning-authority/next-action", observedAt: occurredAt, decisionId: "decision-1" }, ...metadata } });

it("recognizes an exact already-recorded server-observed completion without a new claim", () => {
  expect(existingServerCompletion(issued, 1, current, proof(), new Date("2026-11-20T00:00:00.000Z"))).toEqual({ evidenceId: "evidence-1", verifiedCompletedAt: occurredAt });
});
it.each([
  { metadata: { canonicalEvent } }, { metadata: { canonicalEvent, serverTimeProof: { source: "device", observedAt: occurredAt } } },
  { metadata: { canonicalEvent: { ...canonicalEvent, retentionProbe: false } } }, { userId: "another-user" },
  { actorRole: "STUDENT" }, { status: "raw" },
])("refuses weak, client or mismatched server proof %j", change => {
  expect(existingServerCompletion(issued, 1, current, { ...proof(), ...change }, new Date("2026-11-20T00:00:00.000Z"))).toBeNull();
});
it("does not substitute another item with the same objective", () => {
  expect(existingServerCompletion(issued, 1, { ...current, id: "other-same-objective" }, proof(), new Date("2026-11-20T00:00:00.000Z"))).toBeNull();
});
it.each([{ timeliness: "LATE" }, { excusedAt: new Date(occurredAt) }, { packageHash: "changed" }, { completedEvidenceId: "other-evidence" }])(
  "does not upgrade uncertain or changed item %j", fields => expect(existingServerCompletion(issued, 1, { ...current, ...fields }, proof(), new Date("2026-11-20T00:00:00.000Z"))).toBeNull());
it("rejects a changed answer or future server timestamp; package issuance alone never suffices", () => {
  expect(existingServerCompletion(issued, 0, current, proof(), new Date("2026-11-20T00:00:00.000Z"))).toBeNull();
  expect(existingServerCompletion(issued, 1, current, proof(), new Date("2026-11-08T11:00:00.000Z"))).toBeNull();
  expect(existingServerCompletion(issued, 1, current, null, new Date("2026-11-20T00:00:00.000Z"))).toBeNull();
});
