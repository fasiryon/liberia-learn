/**
 * D-RET targeted review x the persisted decision store (founder decision 2026-11-14).
 * decideLearningAction({ availableCandidateIds }) passes the restriction to resolveLearningDecision, so the decision's
 * action is one of the given candidates; an empty restriction is NO_VALID_RESOURCE (never unrestricted). While a
 * restriction is given, the teacher-override shortcut does not apply: a learner's targeted review of a due objective
 * is a separate decision (own idempotency key) and the override keeps governing the ordinary next action.
 * Without availableCandidateIds the store is unchanged (learning-decision-store.test.ts is the regression).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { replayStudentConceptState } from "@/lib/learning-state/studentLearningModel";

const db = vi.hoisted(() => ({ rows: [] as Record<string, any>[] }));
vi.mock("@/lib/db", () => {
  const learningEvent = {
    findFirst: vi.fn(async () => db.rows.filter((row) => row.eventType === "learning.policy_resolution.v1" &&
      ["TEACHER", "ADMIN"].includes(row.actorRole)).at(-1) ?? null),
    findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => db.rows.filter((row) => where.id.in.includes(row.id))),
    count: vi.fn(async () => 0),
    create: vi.fn(async ({ data }: { data: Record<string, any> }) => { db.rows.push(data); return data; }),
  };
  return { prisma: {
    student: { findFirst: vi.fn(async () => ({ id: "student-a" })) },
    learningEvent,
    $transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback({ learningEvent })),
  } };
});
vi.mock("@/lib/learning-state/masteryWriter", () => ({
  readCanonicalStudentConceptState: vi.fn(async ({ scope, asOf }: { scope: any; asOf: string }) => replayStudentConceptState([], { expectedScope: scope, asOf })),
}));

import { decideLearningAction } from "@/lib/learning-authority/learningDecisionStore";
import { generateLearningCandidates } from "@/lib/learning-authority/learningOrchestrator";
import { compatibilityRelease } from "@/lib/learning-authority/compatibilityRelease";
import { deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";

const input = { schoolId: "school-a", studentId: "student-a", studentUserId: "user-a", idempotencyKey: "student-next-action-v2" };
const release = compatibilityRelease();
const all = generateLearningCandidates({ release, states: release.concepts.map((c) => replayStudentConceptState([], {
  asOf: new Date().toISOString(), expectedScope: { schoolId: "school-a", studentId: "student-a", studentUserId: "user-a",
    conceptId: c.id, ontologyReleaseId: release.id, ontologyReleaseIdentity: deterministicReleaseIdentity(release) } })) });

describe("decideLearningAction with a candidate restriction", () => {
  beforeEach(() => { db.rows.length = 0; });

  it("the fixture has an entry candidate", () => { expect(all.length).toBeGreaterThan(0); });

  it("selects only within the given candidates; unknown ids admit nothing", async () => {
    const only = all[0].id;
    const out = await decideLearningAction({ ...input, idempotencyKey: "student-retention-review-v1:abc", availableCandidateIds: [only] });
    expect(out.decision.status).toBe("SELECTED");
    expect(out.decision.action?.id).toBe(only);
    const none = await decideLearningAction({ ...input, idempotencyKey: "student-retention-review-v1:unknown", availableCandidateIds: ["not-a-candidate:practice"] });
    expect(none.decision.status).toBe("NO_VALID_RESOURCE");
  });

  it("an empty restriction is NO_VALID_RESOURCE, never unrestricted", async () => {
    const out = await decideLearningAction({ ...input, idempotencyKey: "student-retention-review-v1:empty", availableCandidateIds: [] });
    expect(out.decision.status).toBe("NO_VALID_RESOURCE");
    expect(out.decision.action).toBeNull();
  });

  it("a teacher override does not hijack a restricted (targeted review) decision; it still governs the ordinary one", async () => {
    const overrideId = all[0].id;
    await decideLearningAction({ ...input, idempotencyKey: "teacher-override",
      teacherOverride: { candidateId: overrideId, actorId: "teacher-a", role: "TEACHER", reason: "Observed need" } });
    const review = await decideLearningAction({ ...input, idempotencyKey: "student-retention-review-v1:other", availableCandidateIds: ["not-a-candidate:practice"] });
    expect(review.decision.action, "the override candidate is outside the restriction and is not returned").toBeNull();
    expect(review.resolution.teacherOverride).toBeNull();
    const ordinary = await decideLearningAction(input);
    expect(ordinary.resolution.teacherOverride?.actorId).toBe("teacher-a");
    expect(ordinary.decision.action?.id).toBe(overrideId);
  });
});
