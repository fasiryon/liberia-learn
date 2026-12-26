// NARRATED_PICTURE (teaching-blocks/1.4.0 candidate): the sentences, question and lab split, and the contract around them.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { LAB_IDS } from "@/lib/labs/registry";
import { boxValue, fractionFacts, fractionWords, numberWord, PICTURE_TOPICS, pictureProblems, pictureQuestion, pictureSeconds, pictureSteps, type Picture, type PictureKind } from "@/lib/learner-experience/teaching/models/narratedPicture";
import { isKnownRegistryVersion, validatePackageBlocks } from "@/lib/learner-experience/teaching/registries";
import { TEACHING_BLOCK_REGISTRY_1_4, TEACHING_BLOCK_REGISTRY_VERSION_1_4, validateBlock_1_4, validateBlockReferences_1_4, type BlockType_1_4 } from "@/lib/learner-experience/teaching/registry-1.4";
import { TEACHING_BLOCK_REGISTRY_1_3 } from "@/lib/learner-experience/teaching/registry-1.3";
import { lessonBlockRequiresCompletion } from "@/lib/learner-experience/teaching/stemBlocks";
import { validateLessonExperience } from "@/lib/learner-experience/sceneContract";
import type { LessonExperience } from "@/lib/learner-experience/types";

const f = (numerator: number, denominator: number) => ({ numerator, denominator });
const compareOf = (a: [number, number], b: [number, number]): Picture => ({ kind: "COMPARE_FRACTIONS", left: f(...a), right: f(...b) });
const block = (picture: unknown, id = "p") => ({ type: "NARRATED_PICTURE", id, picture });
const say = (picture: Picture) => pictureSteps(picture).map((s) => s.say);

/** Every picture the schema and the model accept. */
const ALL: Picture[] = [{ kind: "PHOTOSYNTHESIS" }, { kind: "ATOMS_REARRANGE" }];
for (let a = 1; a < 12; a++) for (let b = a + 1; b <= 12; b++) for (let c = 1; c < 12; c++) for (let d = c + 1; d <= 12; d++) ALL.push(compareOf([a, b], [c, d]));
for (let boxes = 2; boxes <= 3; boxes++) for (let extra = 1; extra <= 8; extra++) for (let total = 4; total <= 24; total++) ALL.push({ kind: "SOLVE_ON_A_BALANCE", boxes, extra, total });
const VALID = ALL.filter((p) => pictureProblems(p).length === 0);

describe("sentences", () => {
  it("says the fractions example", () => {
    expect(say(compareOf([3, 4], [2, 3]))).toEqual(["Which is greater, three-quarters or two-thirds?", "Cut both bars into twelfths, so every piece is the same size.",
      "Three-quarters is the same as nine-twelfths.", "Two-thirds is the same as eight-twelfths.", "So three-quarters is greater than two-thirds."]);
  });
  it("describes the bar that needs cutting first when the other already fits", () => {
    expect(say(compareOf([3, 4], [1, 2])).slice(2)).toEqual(["One-half is the same as two-quarters.", "The other bar already shows three-quarters.", "So three-quarters is greater than one-half."]);
    expect(say(compareOf([1, 2], [2, 4])).at(-1)).toBe("So one-half is equal to two-quarters.");
  });
  it("says the balance example", () => {
    expect(say({ kind: "SOLVE_ON_A_BALANCE", boxes: 2, extra: 5, total: 17 })).toEqual(["Two x plus five equals seventeen.", "Each box hides the same number. We call it x.", "Subtract five from both sides.", "Now two x equals twelve.", "Divide both sides by two.", "So x equals six."]);
  });
  it("writes numbers and fractions as words, so every voice reads them the same way", () => {
    expect([0, 12, 20, 21, 24].map(numberWord)).toEqual(["zero", "twelve", "twenty", "twenty-one", "twenty-four"]);
    expect([f(1, 2), f(1, 12), f(3, 5), f(9, 20), f(5, 24)].map(fractionWords)).toEqual(["one-half", "one-twelfth", "three-fifths", "nine-twentieths", "five-twenty-fourths"]);
  });
});

describe("every accepted picture", () => {
  it("covers a real number of pictures", () => { expect(VALID.length).toBeGreaterThan(500); });
  it("is under a minute, says no digits or symbols, and never repeats a sentence", () => {
    for (const p of VALID) {
      const said = say(p);
      expect(pictureSeconds(p)).toBeLessThan(60);
      expect(said.join(" ")).not.toMatch(/\d|undefined|NaN|[+=×÷/]/);
      expect(new Set(said).size).toBe(said.length);
    }
  });
  it("asks one question with exactly one right answer and different choices", () => {
    for (const p of VALID) {
      const { options } = pictureQuestion(p);
      expect(options.filter((o) => o.correct)).toHaveLength(1);
      expect(new Set(options.map((o) => o.text)).size).toBe(options.length);
    }
  });
  it("states the true answer", () => {
    for (const p of VALID) {
      const right = pictureQuestion(p).options.find((o) => o.correct)!.text, last = say(p).at(-1)!;
      if (p.kind === "COMPARE_FRACTIONS") {
        const l = p.left.numerator / p.left.denominator, r = p.right.numerator / p.right.denominator, facts = fractionFacts(p), equal = Math.abs(l - r) < 1e-9;
        expect(facts.left / facts.pieces).toBeCloseTo(l); expect(Number.isInteger(facts.left) && Number.isInteger(facts.right)).toBe(true);
        expect(last).toContain(equal ? "is equal to" : l > r ? "is greater than" : "is less than");
        expect(right).toBe(equal ? "They are equal" : l > r ? `${p.left.numerator}/${p.left.denominator}` : `${p.right.numerator}/${p.right.denominator}`);
      }
      if (p.kind === "SOLVE_ON_A_BALANCE") { expect(p.boxes * Number(right) + p.extra).toBe(p.total); expect(last).toBe(`So x equals ${numberWord(boxValue(p))}.`); }
    }
  });
});

describe("refused pictures", () => {
  it.each([
    [compareOf([3, 4], [1, 4]), "picture_pieces_already_equal"], [compareOf([1, 7], [1, 11]), "picture_too_many_pieces"], [compareOf([5, 4], [1, 3]), "picture_fraction_not_less_than_one"],
    [{ kind: "SOLVE_ON_A_BALANCE", boxes: 2, extra: 4, total: 17 }, "picture_box_not_a_whole_number_1_to_9"], [{ kind: "SOLVE_ON_A_BALANCE", boxes: 2, extra: 8, total: 6 }, "picture_box_not_a_whole_number_1_to_9"],
  ])("%j", (picture, code) => { expect(validateBlock_1_4(block(picture)).problems).toContain(`${code}:p`); });
  it("refuses unknown kinds, zero denominators, extra fields and authored sentences or answers", () => {
    for (const bad of [{ kind: "VOLCANO" }, compareOf([1, 0], [1, 2]), { kind: "PHOTOSYNTHESIS", say: ["x"] }, { kind: "PHOTOSYNTHESIS", answer: "x" }]) expect(validateBlock_1_4(block(bad)).block).toBeNull();
    expect(validateBlock_1_4({ ...block({ kind: "PHOTOSYNTHESIS" }), audioUrl: "https://example.invalid/a.mp3" }).block).toBeNull();
  });
  it("fits only its own subject and grades", () => {
    const leaf = block({ kind: "PHOTOSYNTHESIS" });
    expect(validateBlock_1_4(leaf, { subject: "BIOLOGY", grade: 8 }).problems).toEqual([]);
    expect(validateBlock_1_4(leaf, { subject: "MATH", grade: 8 }).problems).toEqual(["block_subject_unfit:NARRATED_PICTURE:MATH"]);
    expect(validateBlock_1_4(leaf, { subject: "SCIENCE", grade: 2 }).problems).toEqual(["block_grade_unfit:NARRATED_PICTURE:2"]);
  });
});

describe("pictures and labs keep separate roles", () => {
  const topics = Object.entries(PICTURE_TOPICS) as [PictureKind, (typeof PICTURE_TOPICS)[PictureKind]][];
  it("names a real lab, and never two pictures for one lab", () => {
    const labs = topics.flatMap(([, t]) => (t.lab ? [t.lab.id] : []));
    for (const id of labs) expect(LAB_IDS).toContain(id);
    expect(new Set(labs).size).toBe(labs.length);
  });
  it("has no picture for a lab that already shows the same thing", () => {
    for (const [, t] of topics) expect(["cell-division", "periodic-table", "pendulum-lab"]).not.toContain(t.lab?.id);
  });
});

describe("teaching-blocks/1.4.0 is a candidate", () => {
  const V14 = TEACHING_BLOCK_REGISTRY_VERSION_1_4, leaf = block({ kind: "PHOTOSYNTHESIS" });
  it("cannot reach a learner: no admitted version has the picture, and 1.4.0 is not admitted", () => {
    expect(isKnownRegistryVersion(V14)).toBe(false);
    expect(validatePackageBlocks(V14, [leaf])).toEqual([`teaching_block_registry_unknown:${V14}`]);
    for (const v of ["1.1.0", "1.2.0", "1.3.0"]) expect(validatePackageBlocks(`teaching-blocks/${v}`, [leaf])[0]).toMatch(/^block_type_unsupported:NARRATED_PICTURE/);
    const base = JSON.parse(fs.readFileSync("curriculum/factory-v4/drafts/4.0.0-draft.6/g7-science-states-of-matter/learner-projection.json", "utf8")) as LessonExperience;
    const at = base.scenes.findIndex((s) => s.teaching && s.type !== "MASTERY_CHECK");
    for (const teaching of [{ blocks: [leaf], visual: undefined }, { blocks: [], visual: leaf }]) {
      const lesson = { ...base, scenes: base.scenes.map((s, i) => (i === at ? { ...s, teaching: { ...s.teaching!, ...teaching } as never } : s)) } as LessonExperience;
      for (const v of ["teaching-blocks/1.3.0", undefined]) expect(() => validateLessonExperience(lesson, { registryVersion: v })).toThrow(/block_type_unsupported:NARRATED_PICTURE/);
      expect(() => validateLessonExperience(lesson, { registryVersion: V14 })).toThrow(/teaching_block_registry_unknown/);
    }
  });
  it("keeps every 1.3.0 entry and adds one", () => {
    expect(Object.keys(TEACHING_BLOCK_REGISTRY_1_4).sort()).toEqual([...Object.keys(TEACHING_BLOCK_REGISTRY_1_3), "NARRATED_PICTURE"].sort());
    for (const [type, e] of Object.entries(TEACHING_BLOCK_REGISTRY_1_3)) expect({ ...TEACHING_BLOCK_REGISTRY_1_4[type as BlockType_1_4], seconds: null }).toEqual({ ...e, seconds: null });
  });
  it("refuses one id used twice, by two pictures or by a picture and another block", () => {
    expect(validateBlockReferences_1_4([leaf, leaf] as never)).toEqual(["duplicate_block_id"]);
    expect(validateBlockReferences_1_4([leaf, { type: "STEP_REVEAL", id: "p", question: "q", steps: [{ text: "a" }] }] as never)).toEqual(["duplicate_block_id"]);
  });
  it("never blocks Continue", () => { expect(lessonBlockRequiresCompletion(leaf as never)).toBe(false); });
});
