import { describe, expect, it } from "vitest";
import { checkTeacherGuideCompleteness } from "@/lib/content-factory/v2/completeness";
import { ar1ReferenceTeacherGuide } from "./fixtures/factory/reference/ar1TeacherGuide";

const req = {
  explicitPhaseId: "explicit-teaching", guidedPhaseId: "guided-practice", noTeachingPhaseIds: ["independent-classwork", "quiz-part-a"],
  // Live AR1 prompts (reference package): demonstrations must not reuse these quantities.
  livePrompts: ["There are 7 counters and 3 are marked. What fraction of the counters are marked?", "Find 3/4 of 20 blocks.", "Find 2/3 of 18 sticks."],
};
const guide = () => structuredClone(ar1ReferenceTeacherGuide());
const rules = (g: ReturnType<typeof guide>) => checkTeacherGuideCompleteness("tg", g, req).map((f) => `${f.rule}:${f.result}`);

describe("C5 TEACHER_GUIDE content checks (on T1's AssembledTeacherGuide shape)", () => {
  it("the AR1 sample guide passes", () => {
    expect(checkTeacherGuideCompleteness("tg", guide(), req)).toEqual([]);
  });
  it.each([3, 4])("refers learner-facing coaching in independent phase %i", (index) => {
    for (const text of ["Divide into equal groups using the denominator.", "Put the selected number above the total."]) {
      const g = guide();
      g.phases[index].script.find(line => line.kind === "LEARNERS_DO")!.text = text;
      expect(rules(g)).toContain("SEQUENCE_INVALID:REFER");
    }
  });
  // Atlas 12-20 on e9ad9c01: phase errors[].correction and errors[].recheck.ask are spoken teacher actions too.
  const error = (correction: string, ask: string, privateRef = "3/8") => ({ errorId: "e", misconceptionId: null, likelyResponse: privateRef,
    trigger: `A learner writes ${privateRef}.`, correction, recheck: { ask, expectedResponse: privateRef } });
  it.each([3, 4])("refers a coached error correction or recheck in no-teaching phase %i", (index) => {
    for (const [correction, ask] of [
      ["Remind them the denominator counts all the parts.", "Have you checked your answer?"],
      ["Ask them to look again at their work.", "What is 3/4 of 8?"],
      ["Tell them to put the selected number above the total.", "Have you finished?"],
      // T2 12-21 on ef7f0e0f: the denominator rule in everyday words is still the rule.
      ["The bottom number counts all the equal parts.", "Have you finished?"],
      ["Ask them to look again at their work.", "Remember, the top number tells how many are chosen. Is yours right?"],
    ]) {
      const g = guide();
      (g.phases[index] as { errors: unknown[] }).errors = [error(correction, ask)];
      expect(rules(g), `${correction} | ${ask}`).toContain("SEQUENCE_INVALID:REFER");
    }
  });
  it("neutral control: a non-coaching correction and recheck pass; private scoring references are not spoken instructions", () => {
    for (const index of [3, 4]) {
      const g = guide();
      // likelyResponse, trigger and recheck.expectedResponse may name answers: the teacher reads them, never says them.
      (g.phases[index] as { errors: unknown[] }).errors = [error("Ask the learner to read the question again aloud.", "Have you answered every part?", "5/8 = 10/16")];
      expect(rules(g)).toEqual([]);
      // T2 12-21: a task may name equal parts, or ask about a number, without saying how to answer.
      (g.phases[index] as { errors: unknown[] }).errors = [error("Read your response again.", "The bar has equal parts. What does the bottom number count?")];
      expect(rules(g)).toEqual([]);
    }
  });
  it("keeps coached error corrections in guided practice (teaching is allowed there)", () => {
    const g = guide();
    (g.phases[2] as { errors: unknown[] }).errors.push(error("Remind them the denominator counts all the parts.", "What is 3/4 of 8?"));
    expect(rules(g)).not.toContain("SEQUENCE_INVALID:REFER");
  });
  it("keeps method instructions in guided practice", () => {
    const g = guide();
    g.phases[2].script.find(line => line.kind === "LEARNERS_DO")!.text = "Put the selected number above the total.";
    expect(rules(g)).toEqual([]);
  });
  it("a verified result that does not follow from the working is REJECT", () => {
    const g = guide(); g.phases[1].demonstrations[1].verifiedSolution.result = "5";
    expect(rules(g)).toContain("ITEM_INCOMPLETE:REJECT");
  });
  it("a teaching demonstration inside the quiz phase is REJECT (no solution coaching)", () => {
    const g = guide(); g.phases[4].demonstrations = [structuredClone(g.phases[1].demonstrations[0])];
    expect(rules(g)).toContain("SEQUENCE_INVALID:REJECT");
  });
  it("one identical correction for every guided question is REFER", () => {
    const g = guide(); g.phases[2].questions[1].correction = g.phases[2].questions[0].correction;
    expect(rules(g)).toContain("FILLER:REFER");
  });
  it("a demonstration reusing a live task's quantities is REFER", () => {
    const g = guide(); const d = g.phases[1].demonstrations[1];
    d.steps = ["Find 3/4 of 20 caps: make 4 equal groups, 20 ÷ 4 = 5 in each group.", "Take 3 groups and count."];
    d.verifiedSolution = { working: "20 ÷ 4 = 5; 3 × 5 = 15.", result: "15" };
    expect(rules(g)).toContain("FILLER:REFER");
  });
  it("a SAY line coaching the method inside the quiz phase is REFER (T2 54de03eb #3)", () => {
    const g = guide(); g.phases[4].script.push({ kind: "SAY", text: "Remember: put the total in the denominator before you answer." } as never);
    expect(rules(g)).toContain("SEQUENCE_INVALID:REFER");
  });
});

it("refuses a false intermediate step even when the final solution is unchanged", () => {
  const g = guide();
  g.phases[1].demonstrations[1].steps.push("8 - 4 = 6.");
  expect(rules(g)).toContain("ITEM_INCOMPLETE:REJECT");
});
