/**
 * T2 M1 REVISE (12-17) P1 "authored scoring conflicts" + the four answer-key probes of T2-TO-COS-T1-ATLAS-M1-CONTROLS:
 * every scoring instruction is bound to the validated structured facts. Component level here; the same negatives through
 * the real derivation (assembly path) are in factory-c6-protected-derivation.test.ts.
 */
import { describe, expect, it } from "vitest";
import { authoredEntryProblems } from "@/lib/content-factory/v2/protectedDocuments";

const choiceItem = { itemId: "q1", version: 1, stimulus: { prompt: "Which fraction is shaded?", options: [{ optionId: "choice1", text: "2/5" }, { optionId: "choice2", text: "5/2" }] } } as never;
const single = { maxPoints: 1, misconceptionSignals: [], moderationNotes: [], key: { kind: "SINGLE_SELECT", correctOptionId: "choice1" } } as never;
const numItem = { itemId: "q2", version: 1, stimulus: { prompt: "8 + 5 = ?" } } as never;
const numeric = (value: number) => ({ maxPoints: 1, misconceptionSignals: [], moderationNotes: [],
  key: { kind: "NUMERIC", key: { value, absoluteTolerance: 0, acceptedUnits: [], wrongUnitCredit: 0 } } }) as never;
const rubric = { maxPoints: 1, misconceptionSignals: [], moderationNotes: [],
  key: { kind: "RUBRIC", rubric: { criteria: [{ criterionId: "work", title: "Method", levels: [{ points: 1, descriptor: "Uses equal groups" }] }] } } } as never;
const check = (item: never, spec: never, text: string) => authoredEntryProblems(item, spec, text);

describe("scoring instructions are bound to structured facts (T2 M1 REVISE P1)", () => {
  it("positive controls: correct statements, explanations and distractor refusals stay valid", () => {
    expect(check(choiceItem, single, "Correct answer: 2/5.")).toEqual([]);
    expect(check(choiceItem, single, "Correct answer: choice1 (2/5). Award 1 point. Do not accept 5/2.")).toEqual([]);
    expect(check(choiceItem, single, "Correct answer: 2/5. If a learner chose choice2: they turned the fraction over; award no credit.")).toEqual([]);
    expect(check(numItem, numeric(13), "Correct answer: 13. Why: 8 + 5 makes 13 because 8 + 2 = 10 and 3 more.")).toEqual([]);
    expect(check(numItem, numeric(13), "Correct answer: 13. Award no credit for 14 or 12.")).toEqual([]);
    expect(check(numItem, numeric(-7), "Correct answer: -7.")).toEqual([]); // a correct negative value
    expect(check(numItem, numeric(-7), "Correct answer: \u22127.")).toEqual([]); // unicode minus
    expect(check(choiceItem, rubric, "Method: award 1 point for equal groups.")).toEqual([]);
  });
  it("T2 numeric probes: an extra accepted value or extra full credit is refused", () => {
    expect(check(numItem, numeric(13), "Correct answer: 13 or 14.")).toContain("claim_conflicts_with_spec");
    expect(check(numItem, numeric(13), "Correct answer: 13. Award full credit for 14.")).toContain("claim_conflicts_with_spec");
    expect(check(numItem, numeric(13), "Correct answer: 13. Accept 13\u201314.")).toContain("claim_conflicts_with_spec");
  });
  it("contradiction: the correct choice only as the explicitly denied alternative is refused", () => {
    const p = check(choiceItem, single, "Correct answer: 5/2, not 2/5.");
    expect(p).toEqual(expect.arrayContaining(["claim_conflicts_with_spec", "claim_denies_correct_answer"]));
  });
  it("extraAnswer: a single-select key naming a second, incompatible option is refused", () => {
    expect(check(choiceItem, single, "Correct answer: 2/5 or 5/2.")).toContain("claim_conflicts_with_spec");
    expect(check(choiceItem, single, "Correct answer: 2/5. Also accept choice2.")).toContain("claim_conflicts_with_spec");
  });
  it("rubric: points outside the criterion's levels and credit for the negated descriptor are refused", () => {
    const p = check(choiceItem, rubric, "Method: award 50 points for unequal groups.");
    expect(p).toEqual(expect.arrayContaining(["rubric_points_unbound", "rubric_descriptor_contradicted"]));
    expect(check(choiceItem, rubric, "Method: award 1 point for unequal groups.")).toContain("rubric_descriptor_contradicted");
    expect(check(choiceItem, rubric, "Method: award 2 points for equal groups.")).toContain("rubric_points_unbound");
  });
  it("negative: -7 is not 7 (signed comparison), with the correct-negative control above", () => {
    const p = check(numItem, numeric(7), "Correct answer: -7.");
    expect(p).toEqual(expect.arrayContaining(["fact_missing_0", "claim_conflicts_with_spec"]));
  });
  it("CoS-INTERIM REVISE (12-18) probes: default deny, credit after a negator, number words", () => {
    const k13 = numeric(13);
    for (const text of [
      "Correct answer: 13. Do not hesitate to award full credit for 14.",
      "Correct answer: 13. 14 is also right.",
      "Correct answer: 13. A response of 14 is correct too.",
      "Correct answer: 13. No matter the method, give full credit to 14.",
      "Correct answer: 13. Accept fourteen.",
      "Correct answer: 13. Accept not only 13 but also 14.",
    ]) expect(check(numItem, k13, text), text).toContain("claim_conflicts_with_spec");
    expect(check(numItem, k13, "Correct answer: 13. Do not hesitate to award full credit for 14.")).toContain("scoring_instruction_ambiguous");
    expect(check(numItem, k13, "Correct answer: 13. Accept not only 13 but also 14.")).toContain("scoring_instruction_ambiguous");
    expect(check(choiceItem, single, "Correct answer: 2/5. Choice2 is equally valid.")).toContain("claim_conflicts_with_spec");
    expect(check(choiceItem, single, "Correct answer: 2/5. When a learner picks choice2, award full credit.")).toContain("feedback_credits_wrong_choice");
  });
  it("default deny outside credit sentences: an unbound number or a wrong option in plain prose is refused, marked explanations are not", () => {
    expect(check(numItem, numeric(13), "Correct answer: 13. Learners who write 14 have also done well.")).toContain("statement_number_unbound");
    expect(check(choiceItem, single, "Correct answer: 2/5. Choice2 is a fine response.")).toContain("statement_names_wrong_option");
    expect(check(numItem, numeric(13), "Correct answer: 13. Why: 8 + 2 = 10, and 3 more makes 13.")).toEqual([]);
    expect(check(numItem, numeric(13), "Correct answer: 13. The question adds 8 and 5.")).toEqual([]); // the item's own numbers
    expect(check(numItem, numeric(13), "Correct answer: 13. Do not accept fourteen.")).toEqual([]); // a refusal, number word read
  });
  it("feedback conditioned on a wrong choice may not award credit for it", () => {
    expect(check(choiceItem, single, "Correct answer: 2/5. If a learner chose choice2: award full credit.")).toContain("feedback_credits_wrong_choice");
  });
});

describe("verbatim spec text is read the same way as authored text (number words on both sides)", () => {
  it("a rubric entry restating a descriptor that contains a number word is not refused", () => {
    const zeroRubric = { maxPoints: 2, misconceptionSignals: [], moderationNotes: [], key: { kind: "RUBRIC", rubric: { criteria: [{ criterionId: "pv", title: "Place value",
      levels: [{ points: 0, descriptor: "Does not mention the digit." }, { points: 2, descriptor: "Explains that the zero holds the tens place, so 306 is 300 + 6." }] }] } } } as never;
    expect(check(numItem, zeroRubric, "Place value (2: Explains that the zero holds the tens place, so 306 is 300 + 6.) Award 2 points.")).toEqual([]);
    expect(check(numItem, zeroRubric, "Place value: award 2 points when a learner says the zero is right, and 5 points for 307.")).toContain("rubric_points_unbound");
  });
});

it("separates answers from points, tolerance and prompt operands", () => {
  for (const text of ["13 or 0.", "13 or 1.", "13. Accept 1.", "13. Treat 8 the same as 13.", "13. Treat 5 like 13."]) {
    expect(check(numItem, numeric(13), "Correct answer: " + text)).toContain("claim_conflicts_with_spec");
  }
  expect(check(numItem, numeric(13), "Correct answer: 13. Award 1 point for 13.")).toEqual([]);
});

describe("Atlas/T2 M1 REVISE (12-18) on 307fc69f: response values are separate from points, tolerance and equivalence", () => {
  const k13 = numeric(13);
  it("an extra response value is refused even when it equals a score value or names an operand", () => {
    for (const rest of ["13 or 1.", "13 or 0.", "13. Award full credit for 1.", "13. Treat 8 the same as 13.", "13. Accept 1.",
      "13 or 14.", "13. Accept 8.", "13. Give 1 point for 8.", "13. 8 is equivalent to 13.", "13. Count 8 like 13."])
      expect(check(numItem, k13, `Correct answer: ${rest}`), rest).toContain("claim_conflicts_with_spec");
  });
  it("controls: the key, points for the key and refusals stay clean; keys 0 and 1 accept their own answer", () => {
    for (const rest of ["13.", "13. Award 1 point for 13.", "13. Award no credit for 14.", "13. Do not accept 5."])
      expect(check(numItem, k13, `Correct answer: ${rest}`), rest).toEqual([]);
    expect(check(numItem, numeric(0), "Correct answer: 0. Accept 0.")).toEqual([]);
    expect(check(numItem, numeric(1), "Correct answer: 1. Accept 1. Award 1 point for 1.")).toEqual([]);
    expect(check(numItem, numeric(1), "Correct answer: 1. Accept 0.")).toContain("claim_conflicts_with_spec");
  });
  it("tolerance is bound to the key: only its own tolerance and range ends", () => {
    const tol = { maxPoints: 1, misconceptionSignals: [], moderationNotes: [],
      key: { kind: "NUMERIC", key: { value: 13, absoluteTolerance: 0.5, acceptedUnits: [], wrongUnitCredit: 0 } } } as never;
    // T2 071a2bab design (kept): only the canonical tolerance sentence is clean; a paraphrased range fails closed.
    expect(check(numItem, tol, "Correct answer: 13. Accept answers within 0.5 of 13.")).toEqual([]);
    expect(check(numItem, tol, "Correct answer: 13. Accept 12 to 14.")).toContain("claim_conflicts_with_spec");
    expect(check(numItem, tol, "Correct answer: 13. Accept answers within 2 of 13.")).toContain("claim_conflicts_with_spec");
    expect(check(numItem, k13, "Correct answer: 13. Accept answers within 1 of 13.")).toContain("claim_conflicts_with_spec");
  });
});
