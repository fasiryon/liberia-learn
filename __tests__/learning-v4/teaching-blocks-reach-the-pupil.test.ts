/** A teaching step keeps its blocks on the way to the pupil. A lesson with a block that may not be delivered is refused, never emptied. */
import { describe, expect, it } from "vitest";
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { toLessonExperience } from "@/lib/curriculum/v2/compat";
import { runG4Proof } from "@/lib/curriculum/v2/g4Proof";
import { assertNoLearnerSecretKeys, LearnerProjectionError, rebuildLearnerExperience } from "@/lib/learner-experience/learnerSafeExperience";
import { resolveLessonDelivery } from "@/lib/learner-experience/lessonRuntime";
import { validateBlock } from "@/lib/learner-experience/teaching/registry";
import { runtimeLessonDelivery } from "../../e2e/product-design-v2/lessonFixtures";

const tip = { type: "CALLOUT", tone: "TIP", title: "Look", text: "Count the equal parts." };
const check = { type: "CHECK", id: "c1", items: [{ id: "i1", prompt: "Which is bigger?", options: [{ id: "a", text: "1/2", feedback: "Yes. Two parts are bigger than four." }, { id: "b", text: "1/4", feedback: "No. Four parts are smaller." }], formativeKey: { expectedOptionId: "a" } }] };
const stored = (teaching: object, step: object = {}) => {
  const proof = runG4Proof("equivalent-fractions.json", "moe-math-g4-s1-p3-number-theory-and-fraction-obj5"); if (proof.status === "REJECTED") throw new Error(proof.errors.join());
  const lesson = JSON.parse(JSON.stringify(proof.lesson)); const at = lesson.scenes.findIndex((scene: any) => scene.type !== "MASTERY_CHECK"); Object.assign(lesson.scenes[at], { teaching }, step); return { lesson, at };
};
const shown = ({ lesson, at }: ReturnType<typeof stored>) => { const result = projectStudentLessonPayload({ title: "Fractions", curriculumV2: lesson }) as any; return { ready: result.studentReady, teaching: result.lessonExperience?.scenes[at].teaching, text: JSON.stringify(result) }; };
const teachingStep = { purpose: "GUIDED_PRACTICE" };

describe("teaching blocks on the way to the pupil", () => {
  it("uses real blocks", () => { for (const block of [tip, check]) expect(validateBlock(block).problems).toEqual([]); });
  it("keeps every block of a teaching step, with its picture", () => {
    const teaching = { phase: "SOLVE_WITH_SUPPORT", blocks: [tip, check], visual: tip }; expect(shown(stored(teaching, teachingStep))).toMatchObject({ ready: true, teaching });
  });
  it.each([
    ["an answer in an independent step", { phase: "PRACTICE_INDEPENDENTLY", blocks: [check] }, { purpose: "INDEPENDENT_PRACTICE" }],
    ["an answer where purpose and phase disagree", { phase: "SOLVE_WITH_SUPPORT", blocks: [check] }, { purpose: "INDEPENDENT_PRACTICE" }],
    ["an answer in a step with no known phase", { phase: "WHATEVER", blocks: [check] }, teachingStep],
    ["an unknown block", { phase: "SOLVE_WITH_SUPPORT", blocks: [{ type: "NEW_BLOCK" }] }, teachingStep],
    ["a known block with an extra field", { phase: "SOLVE_WITH_SUPPORT", blocks: [{ ...tip, teacherNotes: "S3CRET" }] }, teachingStep],
  ])("refuses the lesson for %s", (_what, teaching, step) => {
    const result = shown(stored(teaching, step)); expect(result.ready).toBe(false); expect(result.text).not.toMatch(/S3CRET|expectedOptionId|formativeKey/);
  });
  it("lets an independent step keep a block that holds no answer", () => expect(shown(stored({ phase: "PRACTICE_INDEPENDENTLY", blocks: [tip] }, { purpose: "INDEPENDENT_PRACTICE" }))).toMatchObject({ ready: true, teaching: { blocks: [tip] } }));
  it("refuses any block on a mastery step", () => {
    const experience = JSON.parse(JSON.stringify(toLessonExperience(stored({ phase: "SOLVE_WITH_SUPPORT", blocks: [tip] }).lesson))); experience.scenes.find((scene: any) => scene.type === "MASTERY_CHECK").teaching = { phase: "SOLVE_WITH_SUPPORT", blocks: [tip] };
    expect(() => rebuildLearnerExperience(experience)).toThrow(LearnerProjectionError);
  });
  it("excuses only the blocks of a teaching step from the search for secret names", () => {
    const step = (phase: string, extra: object = {}) => ({ scenes: [{ type: "PRACTICE", teaching: { phase, blocks: [{ answer: "x" }] }, ...extra }] });
    expect(() => assertNoLearnerSecretKeys(step("SOLVE_WITH_SUPPORT"))).not.toThrow();
    for (const bad of [step("PRACTICE_INDEPENDENTLY"), step("SOLVE_WITH_SUPPORT", { answer: "x" }), { teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [{ answer: "x" }] } }]) expect(() => assertNoLearnerSecretKeys(bad)).toThrow(LearnerProjectionError);
  });
});

describe("the live lesson on the pupil's device", () => {
  const open = (teaching: object, extra: object = {}) => {
    const delivery = JSON.parse(JSON.stringify(runtimeLessonDelivery(6))); const at = delivery.scenes.findIndex((scene: any) => scene.type !== "MASTERY_CHECK"); Object.assign(delivery.scenes[at], { teaching }, extra);
    const result = resolveLessonDelivery(delivery) as any; return result.kind === "NATIVE" ? result.experience.scenes[at].teaching : result;
  };
  it("shows the blocks of a teaching step", () => expect(open({ phase: "SOLVE_WITH_SUPPORT", blocks: [tip, check] })).toEqual({ phase: "SOLVE_WITH_SUPPORT", blocks: [tip, check] }));
  it("refuses answers in an independent step, and any key outside the blocks", () => {
    const refused = { kind: "UNAVAILABLE", reason: "NOT_STUDENT_READY" };
    expect(open({ phase: "PRACTICE_INDEPENDENTLY", blocks: [check] })).toEqual(refused); expect(open({ phase: "SOLVE_WITH_SUPPORT", blocks: [tip] }, { correctAnswer: "1/2" })).toEqual(refused);
  });
});
