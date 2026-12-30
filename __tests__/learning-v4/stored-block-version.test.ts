/** A lesson keeps the versions its teaching blocks were made under, and every later check uses exactly those. */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { assertLessonReadyForPupils, lessonRefusalReason } from "@/lib/curriculum/lessonReadiness";
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { assembleCurriculumLessonV2 } from "@/lib/curriculum/v2/assemble";
import { G4_PROOF_CANDIDATE_DIR, G4_PROOF_GENERATED_AT, g4ProofContext, runG4Proof } from "@/lib/curriculum/v2/g4Proof";
import { parseCandidateLessonV2 } from "@/lib/curriculum/v2/parse";
import { resolveLessonDelivery } from "@/lib/learner-experience/lessonRuntime";
import { resolveLessonDelivery as serverDelivery, resolveLessonForHelp } from "@/lib/lessons/lessonExperienceDelivery";
import { teachingBlockProblems } from "@/lib/learner-experience/teaching/teachingDelivery";
import { runtimeLessonDelivery } from "../../e2e/product-design-v2/lessonFixtures";

// Who may open the lesson is another matter. Here everybody may, so that only the version can refuse it.
vi.mock("@/lib/curriculum/learnerEligibility", async (original) => ({ ...(await original<object>()), loadLearnerScope: async () => ({ classIds: ["class-1"] }), learnerMetadataAllowed: () => true, learnerScopeAllows: async () => true, learnerLifecycleAllowed: () => true }));

const OBJECTIVE = "moe-math-g4-s1-p3-number-theory-and-fraction-obj5";
const first = { registryVersion: "teaching-blocks/1.1.0", instructionStandard: "liberialearn-v4-instruction/1.0.0" };
const later = { registryVersion: "teaching-blocks/1.2.0", instructionStandard: "liberialearn-v4-instruction/1.1.0" };
const tip = { type: "CALLOUT", tone: "TIP", title: "Look", text: "Count the equal parts." };
const count = (id: string, label: string) => ({ id, label, unit: "trials", precision: 0, minimum: 0, maximum: 5 });
/** This block exists from 1.2.0 on. */
const table = { type: "MEASUREMENT_TABLE", id: "trials", title: "Trials compared", origin: "MEASURED_BY_LEARNER", originNote: "Row 1 is Design 1. Row 2 is Design 2.",
  columns: [count("lit", "Times it lit"), count("dark", "Times it stayed dark")], trials: [{ lit: null, dark: null }, { lit: null, dark: null }], derived: [] };
const trace = { type: "CODE_TRACE", id: "t1" };

const lesson = (block: object, teachingVersions?: object, phase = "SOLVE_WITH_SUPPORT") => {
  const proof = runG4Proof("equivalent-fractions.json", OBJECTIVE); if (proof.status === "REJECTED") throw new Error(proof.errors.join());
  const curriculumV2 = JSON.parse(JSON.stringify(proof.lesson));
  Object.assign(curriculumV2.scenes.find((scene: any) => scene.type !== "MASTERY_CHECK"), { id: "step-1", purpose: "GUIDED_PRACTICE", teaching: { phase, blocks: [block] } });
  return { title: "Fractions", curriculumV2: { ...curriculumV2, ...(teachingVersions ? { teachingVersions } : {}) } };
};

describe("the version a lesson was made under", () => {
  it("opens a lesson with a later block, and keeps the version on the way to the pupil", () => {
    const shown = projectStudentLessonPayload(lesson(table, later)) as any;
    expect(shown.studentReady).toBe(true); expect(shown.lessonExperience.teachingVersions).toEqual(later);
    expect(shown.lessonExperience.scenes.find((scene: any) => scene.id === "step-1").teaching.blocks).toEqual([table]);
  });
  it.each([["no version", undefined], ["the first version", first]])("refuses the later block under %s", (_name, versions) =>
    expect(lessonRefusalReason(lesson(table, versions))).toContain("step step-1, block MEASUREMENT_TABLE trials"));
  it.each([["an unknown registry", { ...later, registryVersion: "teaching-blocks/9.0.0" }], ["an unknown standard", { ...later, instructionStandard: "other/1.0.0" }], ["half a version", { registryVersion: later.registryVersion }]])(
    "never guesses for %s", (_name, versions) => { expect(lessonRefusalReason(lesson(tip, versions))).not.toBeNull(); expect((projectStudentLessonPayload(lesson(tip, versions)) as any).studentReady).toBe(false); });
  it("allows a later step name only under the later standard", () => {
    expect(lessonRefusalReason(lesson(tip, later, "BUILD_WITH_SUPPORT"))).toBeNull();
    expect(lessonRefusalReason(lesson(tip, first, "BUILD_WITH_SUPPORT"))).not.toBeNull();
  });
  it("keeps code blocks closed under every version", () => {
    for (const minor of [1, 2, 3, 4]) expect(teachingBlockProblems([{ id: "s", type: "PRACTICE", teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [trace] } }], { ...later, registryVersion: `teaching-blocks/1.${minor}.0` })).toHaveLength(1);
  });
});

describe("no lesson is released without its version", () => {
  it("refuses blocks that do not say their version, and names the reason", () => {
    expect(() => assertLessonReadyForPupils(lesson(tip))).toThrow("which version of the teaching blocks");
    expect(() => assertLessonReadyForPupils(lesson(tip, first))).not.toThrow();
  });
  it("still opens such a lesson if it was released before", () => expect(lessonRefusalReason(lesson(tip))).toBeNull());
});

describe("where the version comes from", () => {
  const assembled = (validation?: object) => {
    const [, version, key] = "factory@4.0.0-schoolday-grade4-support.2-draft.1@g4-support-retrieve-reteach-retry".split("@");
    const instruction = JSON.parse(readFileSync(`curriculum/factory-v4/drafts/${version}/${key}/candidate.json`, "utf8")).instruction;
    const candidate = parseCandidateLessonV2(readFileSync(`${G4_PROOF_CANDIDATE_DIR}/equivalent-fractions.json`, "utf8"));
    const outcome = assembleCurriculumLessonV2({ candidate: { ...candidate, instruction }, context: g4ProofContext(OBJECTIVE), validation: validation as never,
      generation: { origin: "AUTHORED_FIXTURE", promptKey: null, promptVersion: null, promptHash: null, model: null, generatedAt: G4_PROOF_GENERATED_AT } });
    if (outcome.status === "REJECTED") throw new Error(outcome.errors.join()); return { stored: (outcome.lesson as any).teachingVersions, standard: instruction.standard };
  };
  it("is written by the assembler: the one the order used, or else the first", () => {
    const ordered = assembled({ teachingRegistryVersion: "teaching-blocks/1.3.0" });
    expect(ordered.stored).toEqual({ registryVersion: "teaching-blocks/1.3.0", instructionStandard: ordered.standard });
    expect(assembled().stored.registryVersion).toBe("teaching-blocks/1.1.0");
  });
});

describe("the live lesson on the pupil's device", () => {
  const open = (teachingVersions?: object) => {
    const delivery = JSON.parse(JSON.stringify(runtimeLessonDelivery(6))); delivery.scenes.find((scene: any) => scene.type !== "MASTERY_CHECK").teaching = { phase: "SOLVE_WITH_SUPPORT", blocks: [table] };
    return resolveLessonDelivery({ ...delivery, ...(teachingVersions ? { teachingVersions } : {}) }) as any;
  };
  it("opens the later block with its version and refuses it without", () => {
    expect(open(later)).toMatchObject({ kind: "NATIVE", experience: { teachingVersions: later } });
    for (const versions of [undefined, first, { ...later, registryVersion: "teaching-blocks/9.0.0" }]) expect(open(versions)).toEqual({ kind: "UNAVAILABLE", reason: "NOT_STUDENT_READY" });
  });
});

/** Atlas, 29 December: unknown and partial pairs fail on every way to a pupil. The block itself is fine under every version. */
describe.each<[string, unknown]>([
  ["an unknown registry", { ...later, registryVersion: "teaching-blocks/9.0.0" }], ["an unknown standard", { ...later, instructionStandard: "liberialearn-v4-instruction/9.0.0" }],
  ["a registry without a standard", { registryVersion: later.registryVersion }], ["a standard without a registry", { instructionStandard: later.instructionStandard }], ["an empty registry", { ...later, registryVersion: "" }],
  ["nothing in the pair", {}], ["null", null], ["a word instead of a pair", "teaching-blocks/1.2.0"],
])("a stored pair with %s", (_name, pair) => {
  const stored = (versions: unknown) => { const made = lesson(tip) as any; made.curriculumV2.teachingVersions = versions; return made; };
  const user = { id: "pupil-1", role: "STUDENT", schoolId: "school-1" };
  const row = (versions: unknown) => { const payload = stored(versions), { identity } = payload.curriculumV2; return { contentId: identity.lessonId ?? "lesson-1", version: "1", contentType: "LESSON", status: "published", grade: 4, subject: "MATH", payload, provenance: { id: "p", lifecycleState: "APPROVED", currentRevisionId: "r", currentRevision: null } }; };
  const direct = (versions: unknown) => ({ curriculumContent: { findUnique: async () => row(versions) } }) as never;
  const work = { id: "work-1", classId: "class-1", class: { schoolId: "school-1" } };
  const scheduled = (versions: unknown) => ({ curriculumContent: { findUnique: async () => null }, scheduledWork: { findUnique: async (query: any) => query.include ? { ...work, content: row(versions), progress: [] } : work } }) as never;
  const refused = { status: 404, reason: "NOT_STUDENT_READY" };

  it("is not released", () => expect(() => assertLessonReadyForPupils(stored(pair))).toThrow());
  it("is not projected: pages, work, textbooks, listening and saved copies use this", () => { const shown = projectStudentLessonPayload(stored(pair)) as any; expect(shown.studentReady).toBe(false); expect(JSON.stringify(shown)).not.toContain(tip.text); });
  it("is refused by its own address, from the schedule and for the helper", async () => {
    await expect(serverDelivery(direct(pair), user, "lesson-1")).rejects.toMatchObject(refused); await expect(serverDelivery(scheduled(pair), user, "work-1", undefined, "SCHEDULED_WORK")).rejects.toMatchObject(refused); await expect(resolveLessonForHelp(direct(pair), user, "lesson-1")).rejects.toMatchObject(refused);
    // The same lesson with a known pair passes this gate and stops only at the next one, the release.
    for (const ask of [serverDelivery(direct(later), user, "lesson-1"), serverDelivery(scheduled(later), user, "work-1", undefined, "SCHEDULED_WORK")]) await expect(ask).rejects.toMatchObject({ reason: "NOT_RELEASED" });
  });
  it("is refused on the pupil's device, also from a saved delivery", () => {
    const delivery = JSON.parse(JSON.stringify(runtimeLessonDelivery(6))); delivery.scenes.find((scene: any) => scene.type !== "MASTERY_CHECK").teaching = { phase: "SOLVE_WITH_SUPPORT", blocks: [tip] };
    expect(resolveLessonDelivery({ ...delivery, teachingVersions: later })).toMatchObject({ kind: "NATIVE" }); expect(resolveLessonDelivery({ ...delivery, teachingVersions: pair })).toEqual({ kind: "UNAVAILABLE", reason: "NOT_STUDENT_READY" });
  });
});

describe("the four Grade 4 school-day lessons made with later blocks", () => {
  it.each(["4.0.0-schoolday-grade4-eod.1-draft.1/g4-eod-evidence-connections", "4.0.0-schoolday-grade4-support.2-draft.1/g4-support-retrieve-reteach-retry",
    "4.0.0-schoolday-primary-computing.2-draft.1/g4-computing-keep-score-with-variables", "4.0.0-schoolday-primary-engineering.2-draft.1/g4-engineering-compare-flashlight-switches"])("%s passes the block check with its own version", (dir) => {
    const read = (name: string) => JSON.parse(readFileSync(`curriculum/factory-v4/drafts/${dir}/${name}`, "utf8")); const { registryVersion, instructionStandard } = read("manifest.json");
    expect(teachingBlockProblems(read("candidate.json").scenes, { registryVersion, instructionStandard })).toEqual([]);
  });
});
