/**
 * Shared statement reading (CoS-INTERIM REVISE 12-18 on 4a306cfe and 7ded2a77): competing results and false equations
 * count against a text; presence of the right value is never enough. Plus the scene-level method checks built on it.
 */
import { describe, expect, it } from "vitest";
import { equations, resultStatements, statesOnly, valuesCalledWrong } from "@/lib/content-factory/v2/statements";
import { guidedSceneShows, workedSceneShows, type LessonScene } from "@/lib/content-factory/v2/completeness";

const worked = (body: string, keyPoints: string[] = []): LessonScene => ({ id: "w", purpose: "MODEL_WORKED_EXAMPLE", title: "Worked example", learnerAction: "Follow.",
  content: { body, keyPoints }, interaction: { kind: "NONE" }, hints: [] });
const D2_GOOD = worked("Find 3/4 of 8 stones. Make 4 equal groups.", ["8 ÷ 4 = 2 stones in each group.", "Take 3 groups.", "3 × 2 = 6. So 3/4 of 8 is 6."]);
const D1_GOOD = worked("There are 9 caps. 2 of them are green.", ["The total is 9.", "Write selected over total: 2/9.", "Result: 2/9 of the caps are green."]);

describe("statements: results and equations", () => {
  it("reads equations and evaluates them left to right; a fraction is a value, not a division", () => {
    expect(equations("8 ÷ 4 = 2 and 3 × 2 = 6")).toEqual([{ text: "8 ÷ 4 = 2", holds: true }, { text: "3 × 2 = 6", holds: true }]);
    expect(equations("8 ÷ 4 × 3 = 6")[0].holds).toBe(true);
    expect(equations("8 ÷ 4 = 3")[0].holds).toBe(false);
    expect(equations("3/4 of 8 is 6")).toEqual([]);
    expect(equations("eight divided... 8 + five = 13")[0].holds).toBe(true); // number words read as digits
  });
  it("reads every result statement, so a competing result is visible", () => {
    expect(resultStatements("Take 3 groups: that is 6. Result: 5.")).toEqual(["5"]);
    expect(resultStatements("3 groups make 6. So the answer is 5.")).toEqual(expect.arrayContaining(["5"]));
    expect(resultStatements("So 3/4 of 8 is 6.")).toEqual(expect.arrayContaining(["6"]));
    expect(valuesCalledWrong("2/9 is wrong; the fraction is 9/2.")).toEqual(["2/9"]);
    expect(statesOnly("So 3/4 of 8 is 6. 3 × 2 = 6.", "6")).toBe(true);
    expect(statesOnly("So 3/4 of 8 is 6. Result: 5.", "6")).toBe(false);
  });
});

describe("method checks: competing values and unshown methods are refused (CoS-INTERIM REVISE on 7ded2a77)", () => {
  it("controls: the correct D1 and D2 worked examples show their methods", () => {
    expect(workedSceneShows("EQUAL_GROUPS", D2_GOOD)).toBe(true);
    expect(workedSceneShows("SELECTED_OVER_TOTAL", D1_GOOD)).toBe(true);
  });
  it("CoS probes: a competing result, no method shown, or the result called wrong is refused", () => {
    expect(workedSceneShows("EQUAL_GROUPS", worked("Find 3/4 of 8. Make 4 equal groups.", ["8 ÷ 4 = 2 in each group.", "Take 3 groups: that is 6.", "Result: 5."]))).toBe(false);
    expect(workedSceneShows("EQUAL_GROUPS", worked("Find 3/4 of 8. Make 4 equal groups.", ["8 ÷ 4 = 2 in each group.", "Take 3 groups.", "3 groups make 6. So the answer is 5."]))).toBe(false);
    expect(workedSceneShows("EQUAL_GROUPS", worked("Find 3/4 of 8. Page 6 is 6 lines long. The answer is 5."))).toBe(false);
    expect(workedSceneShows("SELECTED_OVER_TOTAL", worked("There are 9 caps. 2 of them are green. 2/9 is wrong; the fraction is 9/2."))).toBe(false);
  });
  it("a falsified intermediate step with the correct picture and result is refused", () => {
    expect(workedSceneShows("EQUAL_GROUPS", worked("Find 3/4 of 8 stones. Make 4 equal groups.", ["8 ÷ 4 = 3 stones in each group.", "Take 3 groups.", "So 3/4 of 8 is 6."]))).toBe(false);
  });
  it("a guided response whose feedback states a competing result is not counted", () => {
    const guided = (onSuccess: string): LessonScene => ({ id: "g", purpose: "GUIDED_PRACTICE", title: "Try", learnerAction: "Choose.",
      content: { body: "Find 3/5 of 10 counters. Make 5 equal groups." }, hints: ["How many in each group?"], feedback: { onSuccess, onStruggle: "Try again." },
      interaction: { kind: "SINGLE_CHOICE", items: [{ prompt: "What is 3/5 of 10?", formativeKey: { expectedOptionId: "c" }, options: [
        { id: "a", text: "2", feedback: "2 is one group." }, { id: "c", text: "6", feedback: "Yes." }] }] } });
    expect(guidedSceneShows("EQUAL_GROUPS", guided("Correct: 10 ÷ 5 = 2, and 3 groups make 6."))).toBe(true);
    expect(guidedSceneShows("EQUAL_GROUPS", guided("Correct: 10 ÷ 5 = 2, so the answer is 7."))).toBe(false);
  });
});

it("checks subtraction, precedence and intermediate group statements", () => {
  for (const text of ["8 - 4 = 6", "2 + 2 x 2 = 8", "3 groups of 2 gives 5"]) {
    expect(equations(text)[0].holds).toBe(false);
  }
  for (const text of ["8 - 4 = 4", "2 + 2 x 2 = 6", "3 groups of 2 gives 6"]) {
    expect(equations(text)[0].holds).toBe(true);
  }
  expect(workedSceneShows("EQUAL_GROUPS", worked("Find 3/4 of 8. Share 8 into 4 equal groups. Each group has 2. Take 3 groups: 3 x 2 = 6. So 3/4 of 8 is 6."))).toBe(true);
});

describe("Atlas/T2/CoS M1 REVISE (12-18) on 307fc69f: arithmetic and group steps", () => {
  it("subtraction is an equation, never a range; precedence applies", () => {
    expect(equations("8 - 4 = 6")).toEqual([{ text: "8 - 4 = 6", holds: false }]);
    expect(equations("8 - 4 = 4")[0].holds).toBe(true);
    expect(equations("2 + 2 x 2 = 8")[0].holds).toBe(false);
    expect(equations("2 + 2 x 2 = 6")[0].holds).toBe(true);
    expect(equations("8 + 4 = 6")[0].holds).toBe(false);
    expect(equations("3 x 2 = 6")[0].holds).toBe(true);
    expect(equations("3 * 2 = 6")[0].holds).toBe(true);
  });
  it("an 'N groups of M <verb> c' step is checked as N × M = c", () => {
    expect(equations("3 groups of 2 gives 5.")[0].holds).toBe(false);
    expect(equations("3 groups of 2 gives 6.")[0].holds).toBe(true);
    expect(equations("3 groups of 2 stones makes 6.")[0].holds).toBe(true);
    expect(equations("3 groups of 2 stones makes 5.")[0].holds).toBe(false);
    expect(equations("3 equal groups of 2 is 7.")[0].holds).toBe(false);
  });
  const base = "Find 3/4 of 8. Share 8 into 4 equal groups. Take 3 groups.";
  it("falsified intermediate steps are refused (R2, Atlas)", () => {
    for (const step of ["3 groups of 2 gives 5.", "3 groups of 2. 8 - 4 = 6.", "2 + 2 x 2 = 8."])
      expect(workedSceneShows("EQUAL_GROUPS", worked(`${base} ${step} 3/4 of 8 is 6.`)), step).toBe(false);
  });
  it("correct well-shown examples count, including 'each group has N' and 'x' (R3)", () => {
    expect(workedSceneShows("EQUAL_GROUPS", worked(`${base} 3 groups of 2 gives 6. 3/4 of 8 is 6.`))).toBe(true);
    expect(workedSceneShows("EQUAL_GROUPS", worked(`${base} Each group has 2. 3 x 2 = 6. 3/4 of 8 is 6.`))).toBe(true);
    expect(workedSceneShows("EQUAL_GROUPS", worked("Find 3/4 of 8. Share 8 into 4 equal groups. Each group has 2. Take 3 groups: 3 x 2 = 6. So 3/4 of 8 is 6."))).toBe(true);
  });
});

describe("T2 M1 ruling 12-18: guided credit needs the feedback the learner actually sees on the keyless path", () => {
  const scene = (options: { id: string; text: string; feedback: string }[], feedback?: { onSuccess?: string; onStruggle?: string }): LessonScene => ({ id: "g", purpose: "GUIDED_PRACTICE", title: "Try", learnerAction: "Choose.",
    content: { body: "Find 3/5 of 10 counters. Make 5 equal groups." }, hints: ["How many in each group?"], ...(feedback ? { feedback } : {}),
    interaction: { kind: "SINGLE_CHOICE", items: [{ prompt: "What is 3/5 of 10?", formativeKey: { expectedOptionId: "c" }, options }] } } as LessonScene);
  const right = { id: "c", text: "6", feedback: "Yes: 10 ÷ 5 = 2 in each group, and 3 groups make 6." };
  const wrong = { id: "a", text: "2", feedback: "2 is one group. Take three groups." };
  it("credited: a specific correction on every wrong option and real success feedback, with or without onSuccess", () => {
    expect(guidedSceneShows("EQUAL_GROUPS", scene([wrong, right]))).toBe(true);
    expect(guidedSceneShows("EQUAL_GROUPS", scene([wrong, right], { onSuccess: "Correct: 3 groups make 6.", onStruggle: "Try again." }))).toBe(true);
  });
  it("withheld: hints and onStruggle never replace a missing or non-specific correction", () => {
    for (const [label, options] of [
      ["empty wrong feedback", [{ ...wrong, feedback: " " }, right]],
      ["wrong feedback copies the success feedback", [{ ...wrong, feedback: right.feedback }, right]],
      ["wrong feedback affirms the wrong choice", [{ ...wrong, feedback: "Correct! Well done." }, right]],
      ["empty success feedback", [wrong, { ...right, feedback: "" }]],
      ["success feedback states a competing result", [wrong, { ...right, feedback: "Yes, the answer is 5." }]],
    ] as const) expect(guidedSceneShows("EQUAL_GROUPS", scene([...options], { onSuccess: "Correct: 3 groups make 6.", onStruggle: "Try again." })), label).toBe(false);
  });
});

describe("Atlas REVISE 12-20 on 1949ec64: multi-word group steps and unevaluable group assertions", () => {
  const base = "Find 3/4 of 8. Share 8 into 4 equal groups. Take 3 groups.";
  it("a false group step is not masked by a correct stated result (statement level)", () => {
    expect(statesOnly("3 groups of 2 red stones makes 5. Result: 6.", "6")).toBe(false);
    expect(statesOnly("3 groups of 2 red stones makes 6. Result: 6.", "6")).toBe(true);
    expect(equations("3 equal groups of 2 small red stones gives 5.")[0].holds).toBe(false);
    expect(equations("3 equal groups of 2 small red stones gives 6.")[0].holds).toBe(true);
  });
  it("through the method-completeness path: false working refused, correct working counted", () => {
    expect(workedSceneShows("EQUAL_GROUPS", worked(`${base} Each group has 2. 3 groups of 2 red stones makes 5. Result: 6.`))).toBe(false);
    expect(workedSceneShows("EQUAL_GROUPS", worked(`${base} Each group has 2. 3 groups of 2 red stones makes 6. Result: 6.`))).toBe(true);
  });
  it("a group assertion it cannot evaluate requires review (never counted as shown)", () => {
    for (const step of ["3 groups of 2 stones, put all together, you have 5.", "3 groups of 2 very small round red stones makes 5.", "With 3 groups of 2 we now hold 5 stones."]) {
      expect(equations(step).some((e) => !e.holds), step).toBe(true);
      expect(workedSceneShows("EQUAL_GROUPS", worked(`${base} Each group has 2. ${step} Result: 6.`)), step).toBe(false);
    }
    // a group phrase with no stated result is not an assertion
    expect(equations("Make 3 groups of 2 stones.")).toEqual([]);
    // reference G4 D2 success feedback: two statements, both true (false-refusal control from the composed suite)
    expect(equations("Yes. 5 equal groups of 2, and 3 groups make 6.").every((e) => e.holds)).toBe(true);
    expect(equations("5 equal groups of 2, and 3 groups of 2 make 5.").some((e) => !e.holds)).toBe(true);
  });
});
