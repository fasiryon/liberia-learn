import { describe, expect, it, vi } from "vitest";
import { deterministicReleaseIdentity, GRADE4_MATH_ONTOLOGY_RELEASE as release } from "@/lib/learning-authority/governedGrade4Math";
import { CANONICAL_MASTERY_EVENT_TYPE, CANONICAL_MASTERY_EVENT_SOURCE, replayStudentConceptState, validateCanonicalLearningStateEvent } from "@/lib/learning-state/studentLearningModel";
import { planWrittenReview, projectWrittenSupport, type WrittenReview, type WrittenEvent } from "@/lib/interactive-labs/v2/writtenReview";

vi.mock("@/lib/learning-state/masteryWriter", () => {
  throw new Error("Written observations must never load the mastery writer");
});

const lesson = release.contentBindings.find(b => b.contentType === "LESSON")!;
const key = {
  lessonId: lesson.contentId, lessonVersion: lesson.contentVersion, labId: "synthetic", labVersion: "1",
  questionId: "why", questionVersion: "2", rubricVersion: "3", criterionId: "explains",
  releaseId: release.id, releaseIdentity: deterministicReleaseIdentity(release),
};
const binding = { ...key, approved: true, bindingId: "test", policyId: "test-only",
  objectiveId: "synthetic-objective", conceptId: lesson.conceptId };
const scope = { schoolId: "school", classId: "class", studentId: "student", userId: "account" };
const link = { ...key, scheduledWorkId: "work", runId: "run", runRevision: "run-digest" };
const head = { id: "audit1", revisionSeq: 1 };
function fixture(): WrittenReview {
  const work = { submissionId: "submission", homeworkId: "homework", answerRevision: "answer-digest", link: { ...link } };
  return {
    scope: { ...scope }, membership: { ...scope, active: true }, criterionId: key.criterionId,
    work, seen: structuredClone(work), schedule: { ...scope, ...link }, run: { ...scope, ...link, preview: false, approved: true },
    audit: { ...head, previousId: null, previousObservationId: null, scope: { ...scope }, work: structuredClone(work),
      occurredAt: "2026-12-26T15:00:00.000Z", actorId: "teacher", actorRole: "TEACHER", authorizedHuman: true, action: "MARK" },
    decision: { source: "HUMAN", actorId: "teacher", criterionId: key.criterionId, outcome: "MET" },
  };
}
const first = (review = fixture()) => planWrittenReview(review, null, null, null, [binding])!;
const projection = () => ({ authorizedForCurrentPupil: true, head, review: fixture(), previous: null,
  prior: null, rows: [first()], registry: [binding] });
function correction(prior: WrittenEvent): WrittenReview {
  const r = fixture();
  Object.assign(r.audit, { id: "audit2", revisionSeq: 2, previousId: head.id, previousObservationId: prior.id });
  r.decision.outcome = "NOT_MET";
  return r;
}

describe("private teacher-checked written lab observations", () => {
  it("projects only support fields and never infers independence or copies answers", () => {
    const r = fixture();
    Object.assign(r.decision, { rawAnswer: "PRIVATE", notes: "PRIVATE", score: 99 });
    const row = first(r);
    expect(row).toMatchObject({ ...scope, occurredAt: r.audit.occurredAt, metadata: { action: "OBSERVED" } });
    expect(JSON.stringify(row)).not.toContain("PRIVATE");
    expect(projectWrittenSupport(projection())).toEqual({ conceptId: binding.conceptId, outcome: "MET", help: "UNKNOWN" });
  });

  const mismatches: [string, (r: WrittenReview) => void][] = [
    ["missing enrollment", r => r.membership.active = false],
    ["student vs user", r => r.scope.studentId = r.scope.userId],
    ["different pupil", r => r.run.userId = "other"],
    ["wrong school", r => r.run.schoolId = "elsewhere"],
    ["wrong class", r => r.schedule.classId = "different"],
    ["wrong lesson", r => r.schedule.lessonId = "other"],
    ["different lab for same pupil and schedule", r => r.run.labId = "other"],
    ["undeclared lab", r => r.schedule.labId = "other"],
    ["different schedule", r => r.run.scheduledWorkId = "other"],
    ["null schedules", r => r.schedule.scheduledWorkId = r.run.scheduledWorkId = null],
    ["concurrent run", r => r.run.runRevision = "new"],
    ["same-time replacement", r => r.work.answerRevision = "new-digest"],
    ["changed rubric", r => r.seen.link.rubricVersion = "old"],
    ["changed release", r => r.seen.link.releaseIdentity = "old"],
    ["different audit pupil", r => r.audit.scope.studentId = "other"],
    ["unauthorized actor", r => r.audit.authorizedHuman = false],
    ["different reviewer", r => r.decision.actorId = "other"],
    ["wrong criterion", r => r.decision.criterionId = "other"],
    ["AI suggestion", r => Object.assign(r.decision, { source: "AI" })],
    ["skipped revision", r => r.audit.revisionSeq = 2],
    ["stale head", r => r.audit.previousId = "old"],
  ];
  it.each(mismatches)("aborts %s and hides outdated support", (_, change) => {
    const input = projection();
    change(input.review);
    expect(() => first(input.review)).toThrow();
    expect(projectWrittenSupport(input)).toBeNull();
  });

  it("keeps ordinary marks outside the journal without an approved mapping or human criterion", () => {
    const r = fixture();
    expect(planWrittenReview(r, null, null, null)).toBeNull();
    expect(planWrittenReview(r, null, null, null, [{ ...binding, approved: false }])).toBeNull();
    for (const change of [{ preview: true }, { approved: false }]) {
      const preview = fixture();
      Object.assign(preview.run, change);
      expect(first(preview)).toBeNull();
    }
    r.decision = null;
    expect(first(r)).toBeNull();
  });

  it("rejects ambiguous or ungoverned mappings", () => {
    for (const registry of [[binding, binding], [{ ...binding, conceptId: "invented" }], [{ ...binding, policyId: "" }]]) {
      expect(() => planWrittenReview(fixture(), null, null, null, registry)).toThrow();
    }
  });

  it("replays exactly once and rejects conflicting payloads", () => {
    const row = first();
    expect(planWrittenReview(fixture(), null, null, row, [binding])).toBeNull();
    expect(() => planWrittenReview({ ...fixture(), help: "USED" }, null, null, row, [binding])).toThrow();
  });

  it("supersedes, then withdraws a correction and hides stale or orphaned rows", () => {
    const prior = first(), r = correction(prior);
    const next = planWrittenReview(r, head, prior, null, [binding])!;
    expect(next.metadata).toMatchObject({ action: "SUPERSEDED", previousObservationId: prior.id });
    const corrected = { ...projection(), review: r, head: r.audit, previous: head, prior, rows: [next] };
    expect(projectWrittenSupport(corrected)?.outcome).toBe("NOT_MET");
    for (const change of [{ rows: [prior] }, { rows: [] }, { rows: [next, next] }, { prior: null },
      { authorizedForCurrentPupil: false }, { head }, { registry: [] }]) {
      expect(projectWrittenSupport({ ...corrected, ...change })).toBeNull();
    }
    const withdrawal = correction(next);
    Object.assign(withdrawal.audit, { id: "audit3", revisionSeq: 3, previousId: r.audit.id, action: "WITHDRAW" });
    const tombstone = planWrittenReview(withdrawal, r.audit, next, null, [binding])!;
    expect(tombstone.metadata).toMatchObject({ action: "WITHDRAWN", observation: null, previousObservationId: next.id });
    expect(projectWrittenSupport({ ...corrected, review: withdrawal, head: withdrawal.audit,
      previous: r.audit, prior: next, rows: [tombstone] })).toBeNull();
  });

  it("retires prior support on replacement without a new eligible mapping", () => {
    const prior = first(), r = correction(prior);
    for (const work of [r.work, r.seen, r.audit.work]) work.answerRevision = "replacement";
    expect(planWrittenReview(r, head, prior, null)?.metadata.action).toBe("WITHDRAWN");
    for (const work of [r.work, r.seen, r.audit.work]) work.link = null;
    expect(planWrittenReview(r, head, prior, null, [binding])?.metadata.action).toBe("WITHDRAWN");
  });

  it("cannot enter canonical replay even after repeated human-checked success", () => {
    const options = { asOf: fixture().audit.occurredAt, expectedScope: { schoolId: scope.schoolId,
      studentId: scope.studentId, studentUserId: scope.userId, conceptId: binding.conceptId,
      ontologyReleaseId: release.id, ontologyReleaseIdentity: key.releaseIdentity } };
    const before = replayStudentConceptState([], options);
    const prior = first(), r = correction(prior);
    r.decision.outcome = "MET";
    const next = planWrittenReview(r, head, prior, null, [binding]);
    for (const row of [prior, next]) expect(() => validateCanonicalLearningStateEvent(row as never)).toThrow();
    const canonical = [prior, next].filter(row => String(row.eventType) === CANONICAL_MASTERY_EVENT_TYPE &&
      String(row.source) === CANONICAL_MASTERY_EVENT_SOURCE);
    expect(canonical).toHaveLength(0);
    expect(replayStudentConceptState(canonical as never[], options)).toEqual(before);
  });
});
