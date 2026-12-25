import { describe, expect, it } from "vitest";
import { approvableMark, markFromShare, markOutOf, markPercent, markProblem, suggestedPercent } from "@/lib/assignments/marks";

describe("what a mark means", () => {
  it("rounds a share of the points to a whole mark, halves up", () => {
    expect([markFromShare(85, 100, 20), markFromShare(50, 100, 5), markFromShare(2, 3, 20), markFromShare(0, 4, 10)]).toEqual([17, 3, 13, 0]);
  });
  it("refuses a mark above the points, below 0 or not whole", () => {
    expect([0, 20].map((mark) => markProblem(mark, 20))).toEqual([null, null]);
    for (const mark of [21, -1, 7.5, Number.NaN]) expect(markProblem(mark, 20)).toContain("from 0 to 20");
  });
  it("shows an older mark above the points as stored, and asks for a check", () => {
    expect(markOutOf(18, 20)).toBe("18/20");
    expect(markOutOf(85, 20)).toBe("85/20 (check this mark)");
  });
  it("leaves out of an average what cannot be a mark", () => {
    expect(markPercent(18, 20)).toBe(90);
    for (const [mark, points] of [[null, 20], [85, 20], [5, 0], [5, undefined]] as const) expect(markPercent(mark, points)).toBeNull();
  });
  it("does not take a placeholder for a suggestion", () => {
    expect(suggestedPercent({ aiGrade: 50, aiRationale: "Shows half the steps." })).toBe(50);
    expect(suggestedPercent({ aiGrade: 50, aiRationale: "AI grading encountered an issue — teacher review required." })).toBeNull();
    expect(approvableMark({ aiGrade: 50 }, 20)).toBeNull();
    expect(approvableMark({ aiGrade: null }, 20)).toBeNull();
    expect(approvableMark({ aiGrade: 85 }, 20)).toBe(17);
  });
});
