import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";
import { publishedRelease } from "@/lib/learning-authority/publishedReleases";

// Server snapshots only. No request DTOs, database access, scoring or mastery conversion.
// One history per submission and criterion. A future transaction must lock the
// authority, answer, run and official head until both mark and journal commit.
type Scope = { schoolId: string; classId: string; studentId: string; userId: string };
type Key = {
  lessonId: string; lessonVersion: string; labId: string; labVersion: string;
  questionId: string; questionVersion: string; rubricVersion: string; criterionId: string;
  releaseId: string; releaseIdentity: string;
};
type Link = Key & { runId: string; runRevision: string; scheduledWorkId: string };
type Work = {
  submissionId: string; homeworkId: string; answerRevision: string; link: Link | null;
};
export type WrittenBinding = Key & {
  approved: boolean; bindingId: string; objectiveId: string; conceptId: string; policyId: string;
};
export type WrittenReview = {
  scope: Scope;
  membership: Scope & { active: boolean };
  criterionId: string;
  work: Work;
  seen: Work;
  schedule: { schoolId: string; classId: string; scheduledWorkId: string; lessonId: string;
    lessonVersion: string; labId: string; labVersion: string } | null;
  run: { schoolId: string; userId: string; scheduledWorkId: string; labId: string; labVersion: string;
    runId: string; runRevision: string; approved: boolean; preview: boolean } | null;
  audit: { id: string; work: Work; scope: Scope; previousObservationId: string | null; revisionSeq: number; previousId: string | null;
    occurredAt: string; actorId: string; actorRole: string; authorizedHuman: boolean;
    action: "MARK" | "WITHDRAW" };
  decision: { actorId: string; criterionId: string; source: "HUMAN"; outcome: "MET" | "NOT_MET" } | null;
  help?: "UNKNOWN" | "USED" | "NONE_REPORTED";
};

function requireValid(ok: boolean) {
  if (!ok) throw new Error("invalid_written_lab_review");
}

const present = (v: unknown) => typeof v === "string" && v.trim().length > 0;
const keys: (keyof Key)[] = ["lessonId", "lessonVersion", "labId", "labVersion", "questionId",
  "questionVersion", "rubricVersion", "criterionId", "releaseId", "releaseIdentity"];

function observation(review: WrittenReview, registry: readonly WrittenBinding[]) {
  const { scope, work: { link }, run, schedule, criterionId, decision, audit } = review;
  if (!link) return null;
  requireValid(keys.every(k => present(link[k])) && link.criterionId === criterionId &&
    present(link.scheduledWorkId) && present(link.runId) && present(link.runRevision) &&
    schedule?.scheduledWorkId === link.scheduledWorkId && schedule.schoolId === scope.schoolId &&
    schedule.classId === scope.classId && schedule.lessonId === link.lessonId &&
    schedule.lessonVersion === link.lessonVersion && schedule.labId === link.labId &&
    schedule.labVersion === link.labVersion && run?.scheduledWorkId === link.scheduledWorkId &&
    run.schoolId === scope.schoolId && run.userId === scope.userId && run.labId === link.labId &&
    run.labVersion === link.labVersion && run.runId === link.runId && run.runRevision === link.runRevision);
  if (audit.action === "WITHDRAW" || run.approved !== true || run.preview !== false || !decision) return null;
  requireValid(decision.source === "HUMAN" && decision.actorId === audit.actorId &&
    decision.criterionId === criterionId && ["MET", "NOT_MET"].includes(decision.outcome));
  const matches = registry.filter(b => b.approved === true && keys.every(k => b[k] === link[k]));
  if (!matches.length) return null;
  const { bindingId, objectiveId, conceptId, policyId } = matches[0];
  const release = publishedRelease(link.releaseId);
  requireValid(matches.length === 1 && [bindingId, objectiveId, conceptId, policyId].every(present) &&
    !!release && deterministicReleaseIdentity(release) === link.releaseIdentity &&
    release.concepts.some(c => c.id === conceptId) && release.contentBindings.some(b =>
      b.contentType === "LESSON" && b.contentId === link.lessonId &&
      b.contentVersion === link.lessonVersion && b.conceptId === conceptId));
  const help = review.help ?? "UNKNOWN";
  requireValid(["UNKNOWN", "USED", "NONE_REPORTED"].includes(help));
  return { bindingId, objectiveId, conceptId, policyId, help, outcome: decision.outcome,
    runId: link.runId, runRevision: link.runRevision, scheduledWorkId: link.scheduledWorkId,
    ...Object.fromEntries(keys.map(k => [k, link[k]])) };
}

type Head = { id: string; revisionSeq: number } | null;

// prior is the active observation at the locked previous audit, or null.
// existing is the journal row for this audit, if any. Replay always uses the
// persisted audit timestamp and the original previous head.
export function planWrittenReview(review: WrittenReview, previous: Head,
  prior: WrittenEvent | null, existing: WrittenEvent | null, registry: readonly WrittenBinding[] = []) {
  const { scope, membership, work, audit, criterionId } = review;
  const { schoolId, classId, studentId, userId } = scope;
  requireValid([schoolId, classId, studentId, userId, work.submissionId, work.homeworkId,
    work.answerRevision, criterionId, audit.id, audit.actorId, audit.actorRole].every(present) &&
    membership.active === true && membership.studentId === studentId && membership.userId === userId &&
    membership.schoolId === schoolId && membership.classId === classId &&
    isDeepStrictEqual(work, review.seen) && audit.authorizedHuman === true &&
    isDeepStrictEqual(audit.work, work) && isDeepStrictEqual(audit.scope, scope) &&
    audit.previousObservationId === (prior?.id ?? null) && audit.actorId !== userId &&
    ["MARK", "WITHDRAW"].includes(audit.action) && present(audit.occurredAt) && Number.isFinite(Date.parse(audit.occurredAt)) &&
    audit.previousId === (previous?.id ?? null) && audit.id !== previous?.id &&
    Number.isSafeInteger(audit.revisionSeq) && audit.revisionSeq > 0 &&
    audit.revisionSeq === (previous?.revisionSeq ?? 0) + 1);
  if (prior) requireValid(!!previous && prior.schoolId === schoolId && prior.classId === classId &&
    prior.studentId === studentId && prior.userId === userId && prior.targetId === work.submissionId &&
    prior.metadata.homeworkId === work.homeworkId && prior.metadata.criterionId === criterionId &&
    prior.metadata.auditId === previous.id && prior.metadata.revisionSeq === previous.revisionSeq &&
    !!prior.metadata.observation && prior.metadata.action !== "WITHDRAWN");
  const value = observation(review, registry);
  if (!value && !prior) {
    requireValid(!existing);
    return null;
  }
  const id = "written-lab-v1-" + createHash("sha256")
    .update(JSON.stringify([schoolId, work.submissionId, audit.id, criterionId])).digest("hex");
  const event: WrittenEvent = {
    id, schoolId, classId, studentId, userId, actorId: audit.actorId, actorRole: audit.actorRole,
    source: "homework.written-lab", eventType: "lab.written.formative.v1",
    targetId: work.submissionId, occurredAt: audit.occurredAt,
    metadata: { criterionId, homeworkId: work.homeworkId, answerRevision: work.answerRevision,
      auditId: audit.id, revisionSeq: audit.revisionSeq, previousObservationId: prior?.id ?? null,
      action: value ? (prior ? "SUPERSEDED" : "OBSERVED") : "WITHDRAWN", observation: value },
  };
  if (!existing) return event;
  requireValid(isDeepStrictEqual(existing, event));
  return null;
}

export type WrittenEvent = Scope & {
  id: string; actorId: string; actorRole: string; source: "homework.written-lab";
  eventType: "lab.written.formative.v1"; targetId: string; occurredAt: string;
  metadata: { criterionId: string; homeworkId: string; answerRevision: string; auditId: string;
    revisionSeq: number; previousObservationId: string | null;
    action: "OBSERVED" | "SUPERSEDED" | "WITHDRAWN"; observation: ReturnType<typeof observation> };
};

// Reconstruct the current row from independent server records. Never expose
// the journal itself or an older suggestion when current evidence is missing.
export function projectWrittenSupport(input: {
  authorizedForCurrentPupil: boolean; head: Head; review: WrittenReview; previous: Head;
  prior: WrittenEvent | null; rows: readonly WrittenEvent[]; registry?: readonly WrittenBinding[];
}) {
  const { head, review, previous, prior, rows, registry } = input;
  if (input.authorizedForCurrentPupil !== true || !head || head.id !== review.audit.id ||
      head.revisionSeq !== review.audit.revisionSeq || rows.length !== 1) return null;
  try {
    const expected = planWrittenReview(review, previous, prior, null, registry);
    if (!expected?.metadata.observation || !isDeepStrictEqual(expected, rows[0])) return null;
    const { conceptId, outcome, help } = expected.metadata.observation;
    return { conceptId, outcome, help };
  } catch {
    return null;
  }
}
