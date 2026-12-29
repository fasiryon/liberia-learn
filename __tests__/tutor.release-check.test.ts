import { beforeEach, describe, expect, it, vi } from "vitest";
import { runG4Proof } from "@/lib/curriculum/v2/g4Proof";
import { buildCurriculumContentSnapshot } from "@/lib/curriculum/provenance/snapshot";
import { hashCurriculumSnapshot } from "@/lib/curriculum/provenance/hash";
import { deterministicReleaseIdentity, GRADE4_MATH_ONTOLOGY_RELEASE } from "@/lib/learning-authority/governedGrade4Math";
import { sceneAllowsTutor } from "@/lib/learner-experience/assistancePolicy";
import { resolveLessonDelivery } from "@/lib/lessons/lessonExperienceDelivery";

// The approval, revision, release, school and class checks below are the real ones. Only the rows are made up:
// reviewed native releases exist only in these isolated mocks, never in production data.
const authority = vi.hoisted(() => ({ release: null as any, inventory: null as any }));
const database = vi.hoisted(() => ({ tx: null as any }));
vi.mock("@/lib/learning-authority/publishedReleases", () => ({ publishedRelease: () => authority.release }));
vi.mock("@/lib/learning-authority/governedInventoryRuntime", () => ({ governedInventoryForRelease: () => authority.inventory }));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: (run: (tx: unknown) => unknown) => run(database.tx) } }));

import { resolveTutorContext, tutorIdentityFromContext } from "@/lib/ai/tutor/tutorContext";

const objectiveId = "moe-math-g4-s1-p3-number-theory-and-fraction-obj5";
let row: any;
let tx: any;
let event: any;
let pupil: any;
const learner = { id: "learner", role: "STUDENT", schoolId: "school-a" };
function pin() {
  row.payload.curriculumV2.authoring.releaseIdentity = deterministicReleaseIdentity(authority.release);
  const final = buildCurriculumContentSnapshot(row);
  row.provenance.currentRevision.contentHash = hashCurriculumSnapshot(final.schemaVersion, final.snapshot);
}
beforeEach(() => {
  const result = runG4Proof("equivalent-fractions.json", objectiveId);
  if (result.status === "REJECTED") throw new Error(result.errors.join());
  const lesson = structuredClone(result.lesson);
  row = { id: "row", contentId: lesson.identity.lessonId, version: lesson.identity.version, grade: 4, subject: "MATH", contentType: "lesson", schoolId: "school-a", teacherCreated: false, visibility: "class_only", status: "published", payload: { curriculumV2: lesson }, provenance: { id: "provenance", lifecycleState: "APPROVED", currentRevisionId: "revision", currentRevision: { id: "revision", sequence: 1, snapshotSchemaVersion: 2, contentHash: "" } } };
  event = { id: "approval", revisionId: "revision", lifecycleResult: "APPROVED", eventType: "APPROVED", approvalBasis: "HUMAN_REVIEW", actorType: "USER", actorUserId: "reviewer", reviewAuthority: "PLATFORM", reviewerQualificationRef: "qualification", reviewerQualificationSnapshot: {} };
  authority.release = structuredClone(GRADE4_MATH_ONTOLOGY_RELEASE);
  authority.release.id = lesson.authoring.releaseId;
  authority.release.contentBindings = [{ id: "binding", conceptId: lesson.objectives[0].conceptIds[0], contentId: row.contentId, contentVersion: row.version, contentType: "LESSON", toolPolicyId: "tools" }];
  authority.inventory = { lessons: [{ contentId: row.contentId, version: row.version, objectiveIds: [objectiveId], conceptIds: lesson.objectives[0].conceptIds }], concepts: lesson.objectives[0].conceptIds.map((conceptId) => ({ conceptId, objectiveId })), activities: [] };
  authority.release.items = lesson.assessmentHandoffs.flatMap((ref) => ref.governedItems.map((item) => ({ id: item.itemId, version: item.itemVersion, context: "PRACTICE", prompt: item.prompt, options: item.options, correctIndex: 0 })));
  authority.inventory.activities = authority.release.items.map((item: any) => ({ activityId: item.id, activityVersion: item.version, objectiveId }));
  pin();
  tx = { curriculumContent: { findUnique: vi.fn(async () => row) }, scheduledWork: { findUnique: vi.fn(async () => null), findFirst: vi.fn(async () => ({ id: "work" })) }, teacherLessonAssignment: { findFirst: vi.fn(async () => null) }, student: { findUnique: vi.fn(async () => ({ enrollments: [{ classId: "class", Class: { schoolId: "school-a" } }] })) }, curriculumGovernanceEvent: { findFirst: vi.fn(async () => event) }, curriculumContentRevision: { findFirst: vi.fn(async () => row.provenance.currentRevision) } };
  // The pupil: Grade 4, in a Mathematics class of the same school.
  tx.student.findUnique.mockImplementation(async () => pupil);
  pupil = { currentGrade: 4, deletedAt: null, enrollments: [{ classId: "class", Class: { schoolId: "school-a", subject: "MATH" } }] };
  database.tx = tx;
});

/** The first learning step of the lesson, as the pupil's page names it. */
const step = (sceneId = "rule") => ({ contentId: row.contentId, sceneId });

describe("the helper reads only a lesson that this pupil can open", () => {
  it("answers from a released lesson's learning steps, with no key, feedback or teacher text", async () => {
    const context = await resolveTutorContext(learner as never, step());
    const opened = await resolveLessonDelivery(tx, learner, row.contentId);
    expect(context).toMatchObject({ groundingStrength: "STRONG", releaseId: opened.releaseId, sceneId: "rule", lesson: { id: "row", contentId: row.contentId, revisionId: "revision" } });
    expect(context.sources[0].content).toBe(opened.scenes.find((scene) => scene.id === "rule")!.content.body);
    const allowed = opened.scenes.filter(sceneAllowsTutor).map((scene) => scene.content.body);
    expect(context.sources[1].content.split("\n\n").every((part) => allowed.some((body) => body.includes(part)))).toBe(true);
    expect(JSON.stringify(context)).not.toMatch(/correctIndex|formativeKey|answerKey|teacherNotes|optionFeedback|misconception|hints|expectedObservation/i);
    const again = await resolveTutorContext(learner as never, tutorIdentityFromContext(context), "practice");
    expect(tutorIdentityFromContext(again)).toEqual(tutorIdentityFromContext(context));
  });

  it("no text of a question step reaches the helper", async () => {
    const questions = row.payload.curriculumV2.scenes.filter((scene: any) => ["check", "practice", "reflect", "mastery"].includes(scene.id));
    questions.forEach((scene: any, n: number) => { scene.content.body = `QUESTION_TEXT_${n}`; });
    pin();
    const context = await resolveTutorContext(learner as never, step());
    expect(JSON.stringify(context)).not.toContain("QUESTION_TEXT");
  });

  it("a step the pupil does alone is refused, and its words reach no other step", async () => {
    const fold = row.payload.curriculumV2.scenes.find((scene: any) => scene.id === "fold");
    fold.content.body = "WORDS_OF_THE_FOLD_STEP";
    pin();
    expect(JSON.stringify(await resolveTutorContext(learner as never, step()))).toContain("WORDS_OF_THE_FOLD_STEP");
    await expect(resolveTutorContext(learner as never, step("fold"))).resolves.toBeTruthy();
    fold.type = "PRACTICE";
    pin();
    expect(JSON.stringify(await resolveTutorContext(learner as never, step()))).not.toContain("WORDS_OF_THE_FOLD_STEP");
    await expect(resolveTutorContext(learner as never, step("fold"))).rejects.toMatchObject({ status: 403 });
  });

  // The author's purpose never reaches the pupil's copy, so the server must read it from the released lesson itself.
  it.each([
    ["INDEPENDENT_PRACTICE", "VISUALIZE"], ["APPLY", "VISUALIZE"], ["ASSESS_MASTERY", "DEMONSTRATE"], ["CHECK_UNDERSTANDING", "VISUALIZE"],
    ["INDEPENDENT_PRACTICE", null], ["APPLY", null], ["CHECK_UNDERSTANDING", null], ["PREDICT", null], ["A_PURPOSE_NOBODY_KNOWS", null], [undefined, null],
    ["A_PURPOSE_NOBODY_KNOWS", "VISUALIZE"], ["explain_concept", "VISUALIZE"], ["", "VISUALIZE"], [undefined, "VISUALIZE"], [null, "VISUALIZE"], [7, "VISUALIZE"], [["EXPLAIN_CONCEPT"], "VISUALIZE"], [{ purpose: "EXPLAIN_CONCEPT" }, null],
  ])("a step made for %s, with the phase %s, is closed and lends no words", async (purpose, phase) => {
    const fold = row.payload.curriculumV2.scenes.find((scene: any) => scene.id === "fold");
    fold.content.body = "WORDS_OF_THE_FOLD_STEP"; fold.type = "EXPLANATION"; fold.interaction = { kind: "NONE" }; fold.purpose = purpose;
    if (phase) fold.teaching = { phase, blocks: [] }; else delete fold.teaching;
    pin();
    // The pupil can open the step. Only the helper stays closed, also when the neighbour step asks.
    expect((await resolveLessonDelivery(tx, learner, row.contentId)).scenes.map((scene) => scene.id)).toContain("fold");
    await expect(resolveTutorContext(learner as never, step("fold"))).rejects.toMatchObject({ status: 403 });
    expect(JSON.stringify(await resolveTutorContext(learner as never, step()))).not.toContain("WORDS_OF_THE_FOLD_STEP");
    fold.purpose = "EXPLAIN_CONCEPT"; pin();
    await expect(resolveTutorContext(learner as never, step("fold"))).resolves.toBeTruthy();
  });

  it("the purpose stays on the server", async () => {
    expect(JSON.stringify(await resolveLessonDelivery(tx, learner, row.contentId))).not.toMatch(/"purposes?"/);
    expect(JSON.stringify(await resolveTutorContext(learner as never, step()))).not.toMatch(/"purposes?"/);
  });

  it.each(["check", "practice", "reflect", "mastery"])("stays closed on the question step %s", async (sceneId) => {
    await expect(resolveTutorContext(learner as never, step(sceneId))).rejects.toMatchObject({ status: 403 });
  });

  it("stays closed when the step is left out", async () => {
    await expect(resolveTutorContext(learner as never, { contentId: row.contentId })).rejects.toMatchObject({ status: 403 });
    await expect(resolveTutorContext(learner as never, { contentId: row.contentId, objectiveIds: [objectiveId] })).rejects.toMatchObject({ status: 403 });
  });

  it.each<[string, () => void]>([
    ["a draft", () => { row.status = "draft"; }],
    ["a lesson still in review", () => { row.provenance.lifecycleState = "PENDING_REVIEW"; }],
    ["a withdrawn lesson", () => { row.provenance.lifecycleState = "REVOKED"; }],
    ["text changed after approval", () => { row.payload.curriculumV2.scenes[0].content.body = "Changed"; }],
    ["an approval of an older revision", () => { event.revisionId = "older"; }],
    ["an approval no person gave", () => { event.approvalBasis = "AUTOMATED_RISK_POLICY"; }],
    ["a lesson the release does not list", () => { authority.release.contentBindings = []; }],
    ["a release that is not published", () => { authority.release.status = "CANDIDATE"; pin(); }],
    ["a teacher-only lesson", () => { row.visibility = "teacher_only"; pin(); }],
    ["another school's lesson", () => { row.schoolId = "school-b"; pin(); }],
    ["a class lesson the pupil's class was not given", () => { tx.scheduledWork.findFirst.mockResolvedValue(null); }],
    ["a lesson for another grade", () => { pupil.currentGrade = 5; }],
    ["a subject the pupil does not take", () => { pupil.enrollments[0].Class.subject = "SCIENCE"; }],
    ["a class in another school", () => { pupil.enrollments[0].Class.schoolId = "school-b"; }],
    ["a closed pupil record", () => { pupil.deletedAt = new Date(); }],
    ["a lesson that does not exist", () => { tx.curriculumContent.findUnique.mockResolvedValue(null); }],
  ])("refuses %s", async (_label, change) => {
    await expect(resolveTutorContext(learner as never, step())).resolves.toBeTruthy();
    change();
    await expect(resolveTutorContext(learner as never, step())).rejects.toMatchObject({ status: 404 });
  });

  it("an older-format lesson the pupil can open still has no help", async () => {
    row.payload = { title: "Older lesson", body: "Safe instruction" }; row.provenance = null;
    expect((await resolveLessonDelivery(tx, learner, row.contentId)).compatibility).toBe("LEGACY_COMPATIBLE");
    await expect(resolveTutorContext(learner as never, step())).rejects.toMatchObject({ status: 403 });
    await expect(resolveTutorContext(learner as never, { contentId: row.contentId })).rejects.toMatchObject({ status: 403 });
  });

  it.each([{ lessonVersion: "old" }, { revisionId: "old" }, { releaseId: "old" }, { experienceVersion: "old" }])("asks the pupil to reopen a changed lesson: %j", async (identity) => {
    await expect(resolveTutorContext(learner as never, { ...step(), ...identity })).rejects.toMatchObject({ status: 409 });
  });

  it("a lesson given as class work opens only for that class", async () => {
    tx.curriculumContent.findUnique.mockImplementation(async ({ where }: any) => where.contentId === row.contentId ? row : null);
    tx.scheduledWork.findUnique.mockResolvedValue({ id: "work", content: row, classId: "class", class: { schoolId: "school-a" }, progress: [] });
    expect((await resolveTutorContext(learner as never, { lessonId: "work", sceneId: "rule" })).lesson?.contentId).toBe(row.contentId);
    await expect(resolveTutorContext(learner as never, { lessonId: "work", contentId: "another", sceneId: "rule" })).rejects.toMatchObject({ status: 404 });
    tx.scheduledWork.findUnique.mockResolvedValue({ id: "work", content: row, classId: "other", class: { schoolId: "school-a" }, progress: [] });
    await expect(resolveTutorContext(learner as never, { lessonId: "work", sceneId: "rule" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("which steps count as questions", () => {
  const plain = { type: "EXPLANATION", interaction: { kind: "NONE" }, tools: { allowed: [], prohibited: [] } } as any;
  it("a teaching block with an answer is a question; a worked picture is not", () => {
    expect(sceneAllowsTutor(plain)).toBe(true);
    expect(sceneAllowsTutor({ ...plain, teaching: { phase: "DEMONSTRATE", blocks: [{ type: "AREA_MODEL" }] } })).toBe(true);
    for (const type of ["CHECK", "NUMERIC_RESPONSE", "MISTAKE_ANALYSIS", "A_BLOCK_NOBODY_KNOWS"]) expect(sceneAllowsTutor({ ...plain, teaching: { phase: "DEMONSTRATE", blocks: [{ type }] } })).toBe(false);
  });
  it.each(["PRACTICE_INDEPENDENTLY", "APPLY", "BUILD_INDEPENDENTLY", "TEST", "A_PHASE_NOBODY_KNOWS", "", undefined])("a step with the phase %s is closed, even with no question and no answer in it", (phase) => {
    for (const type of ["PRACTICE", "EXPLANATION"]) expect(sceneAllowsTutor({ ...plain, type, teaching: { phase, blocks: [{ type: "AREA_MODEL" }] } })).toBe(false);
  });
  it("practice with help is open only when its phase says so", () => {
    expect(sceneAllowsTutor({ ...plain, type: "PRACTICE", teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [{ type: "AREA_MODEL" }] } })).toBe(true);
    for (const type of ["PRACTICE", "REFLECTION", "LAB", "A_TYPE_NOBODY_KNOWS"]) expect(sceneAllowsTutor({ ...plain, type })).toBe(false);
  });
  it("a choice question is closed on any kind of step", () => {
    expect(sceneAllowsTutor({ ...plain, interaction: { kind: "MULTIPLE_CHOICE" } })).toBe(false);
  });
});
