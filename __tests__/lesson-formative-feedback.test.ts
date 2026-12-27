/**
 * Keyless guided-practice retry on the actual learner path (T2 M1 ruling 12-18): a wrong selection gets its specific
 * correction, a changed selection on the SAME item gets updated feedback. Feedback is released by the server one
 * answered item and one chosen option at a time (Atlas F1 design: formativeFeedbackFor), only after the unchanged
 * learner delivery authority (role, school, enrollment, exact version, approved native release) passes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runG4Proof } from "@/lib/curriculum/v2/g4Proof";
import { buildCurriculumContentSnapshot } from "@/lib/curriculum/provenance/snapshot";
import { hashCurriculumSnapshot } from "@/lib/curriculum/provenance/hash";
import { deterministicReleaseIdentity, GRADE4_MATH_ONTOLOGY_RELEASE } from "@/lib/learning-authority/governedGrade4Math";
import { resolveFormativeFeedback, resolveLessonDelivery } from "@/lib/lessons/lessonExperienceDelivery";

const authority = vi.hoisted(() => ({ release: null as any, inventory: null as any }));
vi.mock("@/lib/learning-authority/publishedReleases", () => ({ publishedRelease: () => authority.release }));
vi.mock("@/lib/learning-authority/governedInventoryRuntime", () => ({ governedInventoryForRelease: () => authority.inventory }));

const objectiveId = "moe-math-g4-s1-p3-number-theory-and-fraction-obj5";
let row: any, tx: any, event: any, lesson: any;
const learner = { id: "learner", role: "STUDENT", schoolId: "school-a" };
function pin() {
  row.payload.curriculumV2.authoring.releaseIdentity = deterministicReleaseIdentity(authority.release);
  const final = buildCurriculumContentSnapshot(row);
  row.provenance.currentRevision.contentHash = hashCurriculumSnapshot(final.schemaVersion, final.snapshot);
}
beforeEach(() => {
  const result = runG4Proof("equivalent-fractions.json", objectiveId);
  if (result.status === "REJECTED") throw new Error(result.errors.join());
  lesson = structuredClone(result.lesson);
  row = { id: "row", contentId: lesson.identity.lessonId, version: lesson.identity.version, grade: 4, subject: "MATH", contentType: "lesson", schoolId: "school-a", teacherCreated: false, visibility: "class_only", status: "published", payload: { curriculumV2: lesson }, provenance: { id: "provenance", lifecycleState: "APPROVED", currentRevisionId: "revision", currentRevision: { id: "revision", sequence: 1, snapshotSchemaVersion: 2, contentHash: "" } } };
  event = { id: "approval", revisionId: "revision", lifecycleResult: "APPROVED", eventType: "APPROVED", approvalBasis: "HUMAN_REVIEW", actorType: "USER", actorUserId: "reviewer", reviewAuthority: "PLATFORM", reviewerQualificationRef: "qualification", reviewerQualificationSnapshot: {} };
  authority.release = structuredClone(GRADE4_MATH_ONTOLOGY_RELEASE);
  authority.release.id = lesson.authoring.releaseId;
  authority.release.contentBindings = [{ id: "binding", conceptId: lesson.objectives[0].conceptIds[0], contentId: row.contentId, contentVersion: row.version, contentType: "LESSON", toolPolicyId: "tools" }];
  authority.inventory = { lessons: [{ contentId: row.contentId, version: row.version, objectiveIds: [objectiveId], conceptIds: lesson.objectives[0].conceptIds }], concepts: lesson.objectives[0].conceptIds.map((conceptId: string) => ({ conceptId, objectiveId })), activities: [] };
  authority.release.items = lesson.assessmentHandoffs.flatMap((ref: any) => ref.governedItems.map((item: any) => ({ id: item.itemId, version: item.itemVersion, context: "PRACTICE", prompt: item.prompt, options: item.options, correctIndex: 0 })));
  authority.inventory.activities = authority.release.items.map((item: any) => ({ activityId: item.id, activityVersion: item.version, objectiveId }));
  pin();
  tx = { curriculumContent: { findUnique: vi.fn(async () => row) }, scheduledWork: { findUnique: vi.fn(async () => null), findFirst: vi.fn(async () => ({ id: "work" })) }, teacherLessonAssignment: { findFirst: vi.fn(async () => null) }, student: { findUnique: vi.fn(async () => ({ enrollments: [{ classId: "class", Class: { schoolId: "school-a" } }] })) }, curriculumGovernanceEvent: { findFirst: vi.fn(async () => event) }, curriculumContentRevision: { findFirst: vi.fn(async () => row.provenance.currentRevision) } };
});

/** The first delivered keyless formative item and its source item (key and per-option feedback) in the artifact. */
async function firstFormative() {
  const delivery = await resolveLessonDelivery(tx, learner, row.contentId, row.version);
  const scene = delivery.scenes.find((s: any) => s.interaction.kind === "MULTIPLE_CHOICE")! as any;
  expect(scene, "the G4 proof lesson delivers a keyless formative item").toBeTruthy();
  const item = scene.interaction.items[0];
  const source = lesson.scenes.flatMap((s: any) => s.interaction.kind === "SINGLE_CHOICE" ? s.interaction.items : []).find((i: any) => i.id === item.id);
  const right = source.options.findIndex((o: any) => o.id === source.formativeKey.expectedOptionId);
  const wrong = source.options.findIndex((o: any) => o.id !== source.formativeKey.expectedOptionId);
  return { item, source, right, wrong };
}

describe("keyless formative feedback release (same-item retry on the learner path)", () => {
  it("wrong selection -> its specific correction; changed selection on the same item -> updated feedback", async () => {
    const { item, source, right, wrong } = await firstFormative();
    const first = await resolveFormativeFeedback(tx, learner, row.contentId, { version: row.version, itemId: item.id, selectedIndex: wrong });
    expect(first).toEqual({ itemId: item.id, selectedIndex: wrong, matchesKey: false, feedback: source.options[wrong].feedback });
    const second = await resolveFormativeFeedback(tx, learner, row.contentId, { version: row.version, itemId: item.id, selectedIndex: right });
    expect(second).toEqual({ itemId: item.id, selectedIndex: right, matchesKey: true, feedback: source.options[right].feedback });
    expect(second.feedback).not.toBe(first.feedback);
  });
  it("releases only the chosen option of the one item: no key, no other option, no other item", async () => {
    const { item, source, wrong } = await firstFormative();
    const released = JSON.stringify(await resolveFormativeFeedback(tx, learner, row.contentId, { version: row.version, itemId: item.id, selectedIndex: wrong }));
    expect(released).not.toMatch(/expectedOptionId|formativeKey|correctIndex|optionFeedback/);
    for (const [i, o] of source.options.entries()) if (i !== wrong && o.feedback !== source.options[wrong].feedback) expect(released).not.toContain(o.feedback);
  });
  it("uses the unchanged delivery authority: foreign school, non-student, revoked and stale version are refused", async () => {
    const { item } = await firstFormative();
    const ask = (user: any, version = row.version) => resolveFormativeFeedback(tx, user, row.contentId, { version, itemId: item.id, selectedIndex: 0 });
    await expect(ask({ ...learner, schoolId: "school-b" })).rejects.toMatchObject({ status: 404 });
    await expect(ask({ ...learner, role: "TEACHER" })).rejects.toMatchObject({ status: 403 });
    await expect(ask(learner, "0.0.0-stale")).rejects.toMatchObject({ status: 409 });
    row.provenance.lifecycleState = "REVOKED";
    await expect(ask(learner)).rejects.toMatchObject({ status: 410 });
  });
  it("fails closed on unknown items, out-of-range or malformed selections and a missing version", async () => {
    const { item } = await firstFormative();
    for (const request of [
      { version: row.version, itemId: "no-such-item", selectedIndex: 0 },
      { version: row.version, itemId: item.id, selectedIndex: 99 },
      { version: row.version, itemId: item.id, selectedIndex: -1 },
      { version: row.version, itemId: item.id, selectedIndex: 0.5 },
      { version: row.version, itemId: item.id, selectedIndex: "0" },
      { itemId: item.id, selectedIndex: 0 },
      null,
    ]) await expect(resolveFormativeFeedback(tx, learner, row.contentId, request as never), JSON.stringify(request)).rejects.toMatchObject({ status: expect.any(Number) });
  });
  it("never resolves an item that is not delivered as a keyless formative check (assessment items stay server-scored)", async () => {
    const assessmentItemId = lesson.assessmentHandoffs[0]?.governedItems[0]?.itemId;
    if (assessmentItemId) await expect(resolveFormativeFeedback(tx, learner, row.contentId, { version: row.version, itemId: assessmentItemId, selectedIndex: 0 })).rejects.toMatchObject({ status: 404 });
  });
});
