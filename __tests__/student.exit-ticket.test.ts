import { describe, expect, it } from "vitest";
import { handedInNothing, scoreExitTicket, usableExitQuestions } from "@/lib/student/exitTicket";

const five = Array.from({ length: 5 }, (_, i) => ({ question: `Q${i}`, type: "mcq", choices: ["a", "b"], correctAnswer: "1" }));
describe("the final questions of a lesson", () => {
  it("scores the questions that were left out as wrong", () => {
    expect(scoreExitTicket(five, [{ questionIndex: 0, answer: "1" }])).toBe(20);
    expect(scoreExitTicket(five, five.map((_, i) => ({ questionIndex: i, answer: "1" })))).toBe(100);
    expect(scoreExitTicket(five, Array.from({ length: 5 }, () => ({ questionIndex: 0, answer: "1" })))).toBe(20);
  });
  it("gives no score when no answer is known, or there are no questions", () => {
    expect(scoreExitTicket([{ question: "Explain.", type: "short_answer" }], [{ questionIndex: 0, answer: "x" }])).toBeNull();
    expect(scoreExitTicket([], [])).toBeNull(); expect(scoreExitTicket(undefined, [])).toBeNull();
  });
  it("leaves out a question nobody can answer and keeps the place of the others", () => {
    const stored = [{ question: " ", type: "short_answer" }, { question: "Pick", type: "mcq", choices: ["only one"] }, null, { question: "Real", type: "mcq", choices: ["a", "b"], correctAnswer: "0" }];
    expect(usableExitQuestions(stored).map((q) => q.index)).toEqual([3]);
    expect(scoreExitTicket(stored, [{ questionIndex: 3, answer: "0" }])).toBe(100);
  });
  it("never sends the answer to the pupil", () => expect(JSON.stringify(usableExitQuestions(five))).not.toContain("correctAnswer"));
  it("knows an empty hand-in, but a lesson without questions may be finished", () => {
    expect([handedInNothing(five, []), handedInNothing(five, [{ questionIndex: 0, answer: "  " }]), handedInNothing(five, [{ questionIndex: 1, answer: "0" }]), handedInNothing([], [])]).toEqual([true, true, false, false]);
  });
  it("shows and scores a question whose words are kept under prompt", () => {
    const stored = [{ prompt: "1 + 0?", correctAnswer: "1" }];
    expect(usableExitQuestions(stored)).toEqual([{ index: 0, question: "1 + 0?", type: "short_answer" }]);
    expect(scoreExitTicket(stored, [{ questionIndex: 0, answer: "1" }])).toBe(100);
  });
});
