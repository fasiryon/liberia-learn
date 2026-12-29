import { describe, expect, it } from "vitest";
import { isEquation, lessonMoments, sceneStages, tidyBlocks } from "@/lib/learner-experience/lessonMoments";
import { parseLessonBlocks, plainText } from "@/lib/learner-experience/lessonText";
import { ar1ReferenceLessonCandidate } from "../fixtures/factory/reference/ar1ReferenceLesson";
import type { SceneType } from "@/lib/learner-experience/types";

const shape = (markdown: string) => tidyBlocks(parseLessonBlocks(markdown)).map((block) => block.kind === "list" ? `${block.ordered ? "steps" : "points"}:${block.items.length}` : block.kind === "heading" ? `# ${block.text}` : block.kind);
const long = (n: number, word = "word") => Array.from({ length: n }, () => word).join(" ") + ".";

describe("one sequence of learning moments", () => {
  it("keeps a label with its question (owner, 28 December)", () => {
    expect(shape("Question for Understanding:\n\nHow many square metres are inside the garden?")).toEqual(["# Question for Understanding", "paragraph"]);
    expect(shape("**Question for Understanding:**\nHow many?")).toEqual(["# Question for Understanding", "paragraph"]);
  });
  it("never leaves a heading with nothing under it", () => expect(shape("Some text.\n\n**Guided Practice:**")).toEqual(["paragraph"]));
  it("makes one numbered list of written steps, and keeps the numbers of a list that was interrupted", () => {
    expect(shape("Step 1: Find the base.\nStep 2: Find the height.\n\n**Step 3:** Multiply.")).toEqual(["steps:3"]);
    expect(shape("1. One\n\n2. Two\n\n3. Three")).toEqual(["steps:3"]);
    const interrupted = tidyBlocks(parseLessonBlocks("1. One\n\nA note about it.\n\n2. Two"));
    expect(interrupted[2]).toMatchObject({ kind: "list", start: 2 });
  });
  it("does not take a sentence for a label", () => {
    expect(shape("For example:\n\n- a\n- b")).toEqual(["paragraph", "points:2"]);
    expect(shape("Boima says this: the garden is long.")).toEqual(["paragraph"]);
    expect(shape("**Area** is the space inside a shape.")).toEqual(["paragraph"]);
  });
  it("drops lines that only draw a rule", () => expect(shape("One.\n\n---\n\nTwo.")).toEqual(["paragraph", "paragraph"]));
  it("knows an equation", () => {
    const is = (text: string) => isEquation({ kind: "paragraph", text });
    expect([is("A = l × w = 10 × 5 = 50 m²"), is("$$A = l \\times w$$"), is("The area equals the length times the width.")]).toEqual([true, true, false]);
  });
  it("continues a long section on the next screen without parting an equation from its words", () => {
    const moments = lessonMoments(`## Area\n\n${long(90)}\n\n${long(70)}\n\nA = l × w = 50 m²\n\n${long(80)}\n\n${long(60)}`, "Shapes");
    expect(moments.map((m) => m.part)).toEqual([{ at: 1, of: 2 }, { at: 2, of: 2 }]);
    const at = moments[0].blocks.findIndex(isEquation); expect(at).toBe(2);
    expect(moments.map((m) => m.title)).toEqual(["Area", "Area"]); expect(new Set(moments.map((m) => m.id)).size).toBe(2);
  });
  it("names a later screen by its own heading", () => {
    const moments = lessonMoments(`## Lesson\n\n${long(100)}\n\n**Worked Example 1:** ${long(90)}`, "Shapes");
    expect(moments[1]).toMatchObject({ title: "Worked Example 1", role: "EXAMPLE", section: "Lesson" });
  });
  it("never makes a moment called Part 2, and loses no words", () => {
    const body = Array.from({ length: 9 }, (_, i) => `Paragraph ${i} ${long(50, `w${i}`)}`).join("\n\n"), moments = lessonMoments(body, "Rivers");
    expect(moments.length).toBeGreaterThan(1); expect(moments.some((m) => /^part \d/i.test(m.title))).toBe(false);
    expect(moments.map((m) => plainText(m.blocks)).join(" ")).toBe(plainText(parseLessonBlocks(body)));
  });
  it("uses third-level headings as sections when there are no others, and adds the lesson's own summary once", () => {
    expect(lessonMoments("### One\n\nText.\n\n### Two\n\nMore.", "T", "- Remember this").map((m) => m.title)).toEqual(["One", "Two", "Key takeaways"]);
    expect(lessonMoments("## One\n\nText.\n\n## Summary\n\nMore.", "T", "- Remember this")).toHaveLength(2);
  });
  it("marks what was written for the teacher", () => expect(lessonMoments("## Idea\n\nText.\n\n## Teacher Notes\n\nHand out paper.", "T").map((m) => m.audience)).toEqual(["LEARNER", "TEACHER"]));
  it("gives nothing for an empty lesson", () => expect(lessonMoments("", "T")).toEqual([]));
});

describe("a Content Factory lesson has the same four stages", () => {
  it("puts every scene of our reference lesson in one stage, in the authored order", () => {
    const scenes = ar1ReferenceLessonCandidate().scenes, stages = sceneStages(scenes.map((scene) => (scene as unknown as { type: SceneType }).type));
    expect(stages).toHaveLength(scenes.length);
    expect([...new Set(stages)]).toEqual(["DISCOVER", "LEARN", "PRACTICE", "SHOW"]);
    expect(stages[scenes.findIndex((scene) => scene.purpose === "INDEPENDENT_PRACTICE")]).toBe("PRACTICE");
    expect(stages.at(-1)).toBe("SHOW");
  });
  it.each([
    [["EXPLANATION"], ["LEARN"]], [["MASTERY_CHECK"], ["SHOW"]], [[], []], [["REVIEW"], ["DISCOVER"]],
    [["INTRO", "PRACTICE", "EXPLANATION", "PRACTICE", "REFLECTION", "MASTERY_CHECK"], ["DISCOVER", "LEARN", "LEARN", "PRACTICE", "PRACTICE", "SHOW"]],
  ] as const)("%j", (types, stages) => { expect(sceneStages([...types])).toEqual(stages); });
});
