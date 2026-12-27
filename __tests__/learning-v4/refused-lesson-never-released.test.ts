/** A lesson pupils could not open is stopped before release, with the step and block named, and never counts as done. */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { assertLessonReadyForPupils, lessonRefusalReason } from "@/lib/curriculum/lessonReadiness";
import { GRADE4_SCHOOLDAY_ACCEPTED, loadSchooldayPackage } from "@/lib/curriculum/v4/schooldayPackage";
import { runG4Proof } from "@/lib/curriculum/v2/g4Proof";
import { teachingBlockProblems } from "@/lib/learner-experience/teaching/teachingDelivery";
import { completeScheduledLesson } from "@/lib/student/completeScheduledLesson";

const db = vi.hoisted(() => ({ payload: null as any, publishedAt: null as Date | null, progress: null as any, writes: [] as string[] }));
vi.mock("@/lib/db", () => ({ prisma: {
  scheduledWork: { findUnique: async () => ({ id: "work", classId: "class", contentId: "c", class: { id: "class", schoolId: "school", School: { name: "S" } }, content: { grade: 4, subject: "MATH", title: "T", payload: db.payload, publishedAt: db.publishedAt, deliveryProfile: null, moeAlignments: [], waecSyllabusTopics: [] } }) },
  student: { findUnique: async () => ({ id: "student", user: { name: "P" } }) },
  enrollment: { findUnique: async () => ({ id: "enrollment" }) },
  studentProgress: { findUnique: async () => db.progress, createMany: async () => { db.writes.push("create"); return { count: 1 }; }, updateMany: async () => { db.writes.push("complete"); return { count: 0 }; } },
} }));
vi.mock("@/lib/content-bundle/persistence/scheduledWork", () => ({ classifyScheduledWork: () => "LEGACY_UNPINNED" }));

const check = { type: "CHECK", id: "c1", items: [{ id: "i1", prompt: "Which is bigger?", options: [{ id: "a", text: "S3CRET half", feedback: "Yes." }, { id: "b", text: "1/4", feedback: "No." }], formativeKey: { expectedOptionId: "a" } }] };
const lesson = (teaching?: object, step: object = {}) => {
  const proof = runG4Proof("equivalent-fractions.json", "moe-math-g4-s1-p3-number-theory-and-fraction-obj5"); if (proof.status === "REJECTED") throw new Error(proof.errors.join());
  const curriculumV2 = JSON.parse(JSON.stringify(proof.lesson)); if (teaching) Object.assign(curriculumV2.scenes.find((scene: any) => scene.type !== "MASTERY_CHECK"), { id: "step-1", teaching }, step); return { title: "Fractions", curriculumV2 };
};
const refused = () => lesson({ phase: "PRACTICE_INDEPENDENTLY", blocks: [check] }, { purpose: "INDEPENDENT_PRACTICE" });

describe("before a lesson is released", () => {
  it("passes a lesson pupils can open, and leaves older text lessons alone", () => {
    expect(lessonRefusalReason(lesson())).toBeNull();
    expect(lessonRefusalReason(lesson({ phase: "SOLVE_WITH_SUPPORT", blocks: [check] }, { purpose: "GUIDED_PRACTICE" }))).toBeNull();
    expect(lessonRefusalReason({ body: "Old text lesson" })).toBeNull();
  });
  it("names the step and the block, and never what the block says", () => {
    expect(() => assertLessonReadyForPupils(refused())).toThrow("step step-1, block CHECK c1: it holds its answer in a step that pupils do on their own");
    expect(lessonRefusalReason(refused())).not.toMatch(/S3CRET|expectedOptionId|Which is bigger/);
  });
  it("does not repeat stored text that is not a name", () => {
    const [problem] = teachingBlockProblems([{ id: "the answer is 6", type: "PRACTICE", teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [{ type: "S3CRET answer", id: "x y" }] } }]);
    expect(problem).toEqual({ step: "unnamed", block: "unnamed unnamed", why: "the app cannot show this block" });
  });
  it("gives a reason for a lesson that fails another check", () => { const broken = lesson(); broken.curriculumV2.identity.title = { answerKey: "S3CRET" }; expect(lessonRefusalReason(broken)).toBe("the lesson does not pass the checks for pupils"); });
});

describe("a refused lesson is never counted as done", () => {
  const done = (savedOffline?: boolean) => completeScheduledLesson({ user: { id: "user", schoolId: "school" }, scheduledWorkId: "work", savedOffline });
  beforeEach(() => { db.progress = null; db.publishedAt = null; db.writes = []; });
  it("refuses the first completion and writes nothing", async () => { db.payload = refused(); await expect(done()).rejects.toMatchObject({ status: 409 }); expect(db.writes).toEqual([]); });
  // The stub stops at the first record, so 500 here means that the completion was written.
  it("saves work done offline while the lesson was released", async () => { db.payload = refused(); db.publishedAt = new Date(); await expect(done(true)).rejects.toMatchObject({ status: 500 }); expect(db.writes).toEqual(["create", "complete"]); });
  it("does not take the word of the device for a lesson that was never released, or for one sent online", async () => {
    db.payload = refused(); await expect(done(true)).rejects.toMatchObject({ status: 409 }); db.publishedAt = new Date(); await expect(done()).rejects.toMatchObject({ status: 409 }); expect(db.writes).toEqual([]);
  });
  it("still records an older text lesson", async () => { db.payload = { body: "Old text lesson" }; await expect(done()).rejects.toMatchObject({ status: 500 }); expect(db.writes).toEqual(["create", "complete"]); });
  it("still records a lesson pupils can open", async () => { db.payload = lesson(); await expect(done()).rejects.toMatchObject({ status: 500 }); expect(db.writes).toEqual(["create", "complete"]); });
});

describe("the Grade 4 school day used in the demo", () => {
  it.each(Object.keys(GRADE4_SCHOOLDAY_ACCEPTED))("%s still opens there, though it cannot be released as it is", (selection) => {
    const { experience } = loadSchooldayPackage(selection);
    expect(experience.scenes.some((scene) => scene.teaching?.blocks.length)).toBe(true);
    // The purpose of a step is only in the stored lesson, so the release check reads that and not the pupil copy.
    const [, version, key] = selection.split("@");
    const stored = JSON.parse(readFileSync(`curriculum/factory-v4/drafts/${version}/${key}/candidate.json`, "utf8"));
    expect(teachingBlockProblems(stored.scenes).length).toBeGreaterThan(0);
  });
});
