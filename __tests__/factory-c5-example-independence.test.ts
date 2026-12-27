import { describe, expect, it } from "vitest";
import { checkExampleIndependence, lessonExampleUnits, teacherGuideExampleUnits, type LiveItem } from "@/lib/content-factory/v2/completeness";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { ar1ReferenceLessonScenes } from "./fixtures/factory/reference/ar1LessonScenes";
import { ar1ReferenceTeacherGuide } from "./fixtures/factory/reference/ar1TeacherGuide";

/** The 17 keyed AR1 reference items with their real answers (rubric items have no single keyed answer). */
export const AR1_LIVE: LiveItem[] = Object.entries(AR1_REFERENCE_AUTHORED).flatMap(([task, items]) => items.flatMap((a, i): LiveItem[] => {
  const k = a.key as { kind: string; acceptedAnswers?: string[]; key?: { value: number }; correctOptionId?: string };
  const answers = k.kind === "SHORT_CONSTRUCTED" ? k.acceptedAnswers! : k.kind === "NUMERIC" ? [String(k.key!.value)]
    : k.kind === "SINGLE_SELECT" ? [a.options!.find((o) => o.optionId === k.correctOptionId)!.text] : [];
  return answers.length ? [{ itemId: `${task}#${i + 1}`, text: `${a.prompt} ${a.context ?? ""}`, answers }] : [];
}));

describe("C5 example independence: teaching material never discloses a live item", () => {
  it("covers all 17 keyed reference items", () => { expect(AR1_LIVE.length).toBe(17); });
  it("a worked example equal to a quiz item is REJECT", () => {
    const f = checkExampleIndependence("lesson", [{ path: "s", text: "Find 3/4 of 20 stones: 20 ÷ 4 = 5, and 3 × 5 = 15." }], AR1_LIVE);
    expect(f.map((x) => x.result)).toContain("REJECT");
  });
  it("an example with fresh quantities passes", () => {
    expect(checkExampleIndependence("lesson", [{ path: "s", text: "Find 3/4 of 8 caps: 8 ÷ 4 = 2, and 3 × 2 = 6." }], AR1_LIVE)).toEqual([]);
  });
  it("the AR1 reference lesson discloses no live item", () => {
    expect(checkExampleIndependence("lesson", lessonExampleUnits(ar1ReferenceLessonScenes()), AR1_LIVE)).toEqual([]);
  });
  it("the AR1 reference teacher guide discloses no live item", () => {
    expect(checkExampleIndependence("tg", teacherGuideExampleUnits(ar1ReferenceTeacherGuide()), AR1_LIVE)).toEqual([]);
  });
});
