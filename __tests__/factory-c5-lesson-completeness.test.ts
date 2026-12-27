/** C5 LESSON (T2 C5 v1.0 D checks) against AR1's five phases, with hand-authored reference scenes (not a generation). */
import { describe, expect, it } from "vitest";
import { checkExampleIndependence, checkLessonCompleteness as check, guidedSceneShows, lessonRequirementRules, workedSceneShows } from "@/lib/content-factory/v2/completeness";
import { equations, plainMath, resultStatements } from "@/lib/content-factory/v2/statements";
import { methodVerified } from "@/lib/content-factory/v2/teacherGuide";
import { AR1_REQUIRED_TERMS, ar1ReferenceLessonScenes } from "./fixtures/factory/reference/ar1LessonScenes";

const REQ = { requiredTerms: AR1_REQUIRED_TERMS, minWorkedExamples: 2, minGuidedAttempts: 2 };
type S = ReturnType<typeof ar1ReferenceLessonScenes>[number];
const run = (edit?: (s: S[]) => S[]) => check("g4-frac-obj4-lesson", { scenes: (edit ?? ((x) => x))(ar1ReferenceLessonScenes()) } as never, REQ);
const rules = (f: ReturnType<typeof check>) => [...new Set(f.map((x) => `${x.rule}:${x.result}`))].sort();
const ev = (f: ReturnType<typeof check>) => f.map((x) => x.evidence);

describe("C5 lesson completeness", () => {
  it("the populated reference lesson passes", () => expect(run()).toEqual([]));
  it("a missing phase and a reordered sequence are rejected", () => {
    expect(ev(run((s) => s.filter((x) => x.purpose !== "INDEPENDENT_PRACTICE")))).toContain("phase missing: independent-work");
    expect(rules(run((s) => [s[4], ...s.slice(0, 4), ...s.slice(5)]))).toContain("SEQUENCE_INVALID:REJECT");
  });
  it("only one worked example, or a worked example without data or steps", () => {
    expect(ev(run((s) => s.filter((x) => x.id !== "s3-d2")))).toContain("1 distinct worked examples, 2 required");
    expect(ev(run((s) => s.map((x) => x.id === "s2-d1" ? { ...x, content: { body: "Look at the caps and find the fraction.", keyPoints: ["Count them."] } } : x))))
      .toEqual(expect.arrayContaining(["worked example without data (no quantities)", "worked example without ordered steps"]));
  });
  it("a required term not taught before guided practice", () => {
    const f = run((s) => s.map((x) => x.id === "s3-d2" || x.id === "s4-symbols" ? { ...x, content: { ...x.content, body: x.content.body.replace(/equal groups?/g, "piles") },
      interaction: x.interaction.kind === "DIAGRAM_REVEAL" ? { ...x.interaction, steps: x.interaction.steps!.map((st) => ({ ...st, description: st.description.replace(/equal groups?/g, "piles"), label: st.label.replace(/equal groups?/gi, "piles") })) } : x.interaction } : x));
    expect(ev(f)).toContain("term not taught before guided practice: equal groups");
  });
  it("representations must move concrete -> pictorial -> abstract (and all three must exist)", () => {
    expect(ev(run((s) => s.map((x) => x.pedagogy?.representation === "PICTORIAL" ? { ...x, pedagogy: { representation: "ABSTRACT" } } : x))))
      .toContain("concrete, pictorial and abstract representations are all required");
    expect(ev(run((s) => s.map((x) => x.id === "s3-d2" ? { ...x, pedagogy: { representation: "ABSTRACT" } } : x))))
      .toContain("representations do not move concrete -> pictorial -> abstract");
  });
  it("guided practice needs response-specific correction and a retry path", () => {
    const f = run((s) => s.map((x) => x.id === "s5-guided-d1" ? { ...x, hints: [], feedback: undefined,
      interaction: { ...x.interaction, items: x.interaction.items!.map((it) => ({ ...it, options: it.options.map((o) => o.id === "b" ? { ...o, feedback: "Wrong." } : o) })) } } : x));
    expect(ev(f)).toEqual(expect.arrayContaining(["guided attempt without a retry path", "wrong option without response-specific correction"]));
    expect(ev(run((s) => s.filter((x) => x.id !== "s6-guided-d2")))).toContain("1 answerable guided attempts, 2 required");
  });
  it("no summary after practice", () => {
    expect(ev(run((s) => s.filter((x) => x.id !== "s8-summary")))).toContain("no summary after practice");
  });
});

// The lesson prompt tells the writer to put mathematics in TeX, so a lesson that obeys it must read the same to every check.
const D = [{ methodId: "D1", check: "SELECTED_OVER_TOTAL" as const, minWorkedExamples: 1, minGuidedAttempts: 1 },
  { methodId: "D2", check: "EQUAL_GROUPS" as const, minWorkedExamples: 1, minGuidedAttempts: 1 }];
const inTex = (v: unknown): unknown => typeof v === "string"
  ? v.replace(/(\d+)\/(\d+)/g, (_m, a: string, b: string) => `$\\frac{${a}}{${b}}$`).replace(/(\d+) ([×÷]) (\d+) = (\d+)/g, (_m, a: string, o: string, b: string, c: string) => `$${a} ${o === "×" ? "\\times" : "\\div"} ${b} = ${c}$`)
  : Array.isArray(v) ? v.map(inTex) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, inTex(x)])) : v;
describe("mathematics written in TeX", () => {
  const checkAll = (scenes: unknown) => check("lesson", { scenes } as never, { ...REQ, methods: D });
  it("a correct lesson passes and a false equation is still caught", () => {
    const scenes = inTex(ar1ReferenceLessonScenes());
    expect(JSON.stringify(scenes)).toContain("frac{3}{4}");
    expect(checkAll(scenes)).toEqual([]);
    const wrong = JSON.parse(JSON.stringify(scenes).replace("3 \\\\times 2 = 6", "3 \\\\times 2 = 7"));
    expect(ev(checkAll(wrong))).toContain("method D2: 0 verified worked examples, 1 required");
  });
  it("an example that gives away a live quiz answer is found", () => {
    const live = [{ itemId: "q1", text: "There are 7 rulers. 3 are red. What fraction are red?", answers: ["3/7"] }];
    expect(checkExampleIndependence("lesson", [{ path: "s", text: "So the fraction is $\\frac{3}{7}$." }], live)).toHaveLength(1);
    expect(checkExampleIndependence("lesson", [{ path: "s", text: "So the fraction is $\\frac{2}{7}$." }], live)).toEqual([]);
  });
});
describe("reading mathematics as the pupil's page does (T1's cases)", () => {
  it.each([
    [String.raw`$3\times2=7$`, "3 × 2 = 7"], [String.raw`\(8\div4=2\)`, "8 ÷ 4 = 2"], [String.raw`$3\cdot2=6$`, "3 × 2 = 6"], [String.raw`$8 - 3 = 5$`, "8 - 3 = 5"],
    [String.raw`$1\frac{3}{4}$`, "1 3/4"], [String.raw`$\frac{1}{2}3$`, "1/2 3"], [String.raw`$\frac12\frac34$`, "1/2 3/4"], [String.raw`$\frac34$ of 8`, "3/4 of 8"], [String.raw`$\dfrac{ 3 }{4}$`, "3/4"],
    [String.raw`1$\frac{3}{4}$`, "1 3/4"], ["$6$.", "6."], ["3 / 7", "3/7"], ["It has 12 caps.", "It has 12 caps."],
  ])("%s", (tex, plain) => expect(plainMath(tex)).toBe(plain));
  it.each([[String.raw`$3 \times 2 = 7$`, false], [String.raw`$3\times2=7$`, false], [String.raw`$3 \times 2 = \boxed{7}$`, false], [String.raw`$3\ast2=7$`, false],
    [String.raw`$3\times2=\color{red}7$`, false], [String.raw`$3\times2=6$`, true], [String.raw`$8-3=5$`, true],
    ["7 = 3 × 2", false], ["6 = 3 × 2", true], ["8 ÷ 4 = 2 × 3 = 6", false], ["2 + 4 = 3 × 2 = 6", true], ["3/4 of 8 = 3 × 2 = 6", true], ["3/4 of 8 = 3 × 2 = 7", false], ["8 ÷ 4 × 3 = 6", true]])("the equations in %s hold: %s", (tex, holds) => {
    const found = equations(tex); expect(found.length).toBeGreaterThan(0); expect(found.every((e) => e.holds)).toBe(holds);
  });
  it.each(["- 8 ÷ 4 = 2\n- 3 × 2 = 6", "* 8 ÷ 4 = 2\n* 3 × 2 = 6", "+ 8 ÷ 4 = 2\n+ 3 × 2 = 6", "1. 8 ÷ 4 = 2\n2. 3 × 2 = 6", String.raw`$$8 \div 4 = 2 \\ 3 \times 2 = 6$$`, "- $8\\div4=2$\n- $3\\times2=6$",
    "Group 1 = 2 × 3", "Step 1 = 8 ÷ 4", "Picture 2 = 3 + 5", "Step 1 - 8 ÷ 4 = 2", "3 groups of 2 = 3 × 2 = 6", "6 ÷ 4 = 1 1/2", "1,000 + 200 = 1,200", "3/4 × 8 = 6", "(2 + 4) × 3 = 18", "14 - 13 = 1", "3 × 2 equals 6", "3/4 of 8 equals 6", "3 groups of 2 equals 6"])("correct working is accepted: %s", (text) => {
    expect(equations(text).filter((e) => !e.holds)).toEqual([]);
  });
  it.each(["- 8 ÷ 4 = 2\n- 3 × 2 = 7", String.raw`$$8 \div 4 = 2 \\ 3 \times 2 = 7$$`, "Step 1 - 8 ÷ 4 = 3", "3 groups of 2 = 3 × 2 = 7", "3 groups of 2 = 7 × 1", String.raw`$\left(3 \times 2\right) = 7$`, "(3 × 2) = 7", "3/4 × 8 = 7", "each group 3 × 2 = 7", "3 × 2 = **7**", "**3 × 2** = 7", "3 × 2 = __7__", "the set 7 = 3 × 2", "each group 7 = 3 × 2", "3 × 2 equals 7", "1,000 + 200 = 1,300"])("wrong working is refused: %s", (text) => {
    expect(equations(text).some((e) => !e.holds)).toBe(true);
  });
  it("reads the result of a sum", () => {
    expect(resultStatements("So 3/4 of 8 = 3 × 2 = 6.")).toEqual(["6"]); expect(resultStatements("The answer is 2 × 3 = 6.")).toEqual(["6"]); expect(resultStatements("The answer is 7 × 1.")).toEqual(["7"]);
  });
  const example = (body: string, keyPoints: string[] = []) => ({ ...ar1ReferenceLessonScenes().find((s) => s.id === "s3-d2")!, title: "Find 3/4 of 8", content: { body, keyPoints }, interaction: { kind: "NONE" } }) as never;
  const start = "Find 3/4 of 8. Make 4 equal groups.", end = "Take 3 groups. So 3/4 of 8 is 6.";
  it.each([["sentences", `${start} 8 ÷ 4 = 2. ${end} 3 × 2 = 6.`, []], ["bullets", `${start}\n- 8 ÷ 4 = 2\n- 3 × 2 = 6\n${end}`, []], ["dashed key points", `${start} ${end}`, ["- 8 ÷ 4 = 2", "- 3 × 2 = 6"]], ["key points", `${start} ${end}`, ["8 ÷ 4 = 2", "3 × 2 = 6"]],
    ["bold", `${start} 8 ÷ 4 = **2**. Take 3 groups. 3 × 2 = 6. So 3/4 of 8 is **6**.`, []], ["so for a step", `${start} 8 ÷ 4 = 2, so there are 2 in each group. ${end} 3 × 2 = 6.`, []], ["so each group", `${start} 8 ÷ 4 = 2. So each group is 2 caps. ${end} 3 × 2 = 6.`, []]])(
    "a worked example written as %s counts, and does not with a wrong step", (_name, body, points) => {
      expect(workedSceneShows("EQUAL_GROUPS", example(body, points))).toBe(true);
      expect(workedSceneShows("EQUAL_GROUPS", example(body.replace("3 × 2 = 6", "3 × 2 = 7"), points.map((x) => x.replace("3 × 2 = 6", "3 × 2 = 7"))))).toBe(false);
    });
  const groups = (step: string) => example(`${start} There are 8 caps. 8 ÷ 4 equals 2. ${step}. ${end} 3 × 2 = 6.`);
  const counted = (step: string) => ({ ...(example(`There are 9 caps. 2 of them are green. ${step}. So the fraction is 2/9.`) as object), title: "What fraction are green?" }) as never;
  it.each(["So each group gets 2 caps", "So there are 2 caps in each of the 4 groups", "So we put 2 caps in each group", "So every group has 2 caps", "So one group is 2 caps", "So 1/4 of 8 is 2", "So 1/4 of 8 = 2", "So one quarter of 8 is 2", "So each quarter is 2", "So 1 group has 2", "So each equal group has 2 caps", "So we make 4 groups", "So there are 4 groups of 2", "So 4 groups of 2 make 8", "So 8 shared into 4 groups gives 2 in each", "So each part has 2 caps", "So each share is 2", "Each group has 2 caps", "That makes 2 in each group", "So 3 groups have 6 caps", "So 3 groups make 6", "So the 3 groups have 3 × 2 = 6 caps", "So we take 3 of the 4 groups", "So the bottom number is 4", "So the bottom number tells us to make 4 groups", "So the top number is 3", "So we need 4 equal groups", "so in each group there are 2 caps", "so each group = 2", "so each group will have 2", "So 3 groups with 2 in each is 6", "so there are 4 equal groups with 2 in each", "so 8 ÷ 4 = 2 in each group", "so 3/4 of 8 is 6, with 2 in each group", "so she has 6 caps, with 2 in each group", "so each group has 1/4 of the caps", "So the answer is 6", "So we have 8 caps to share", "So we get 6 caps", "So 3 groups are 3/4 of the caps", "So 8 caps shared into 4 equal groups gives 2 in each group"])("a true step counts: %s", (step) => expect(workedSceneShows("EQUAL_GROUPS", groups(step))).toBe(true));
  it.each(["So each group gets 3 caps", "So every group has 3 caps", "So 1/4 of 8 is 3", "So each part has 3 caps", "So each share is 3", "So 3 groups have 7 caps", "So 3 groups make 7", "So there are 4 groups of 3", "So there are 3 caps in each of the 4 groups", "So the answer is 5", "So 3/4 of 8 is 5", "So we get 7", "so in each group there are 3 caps", "so there are 3 green caps in each group", "so each group = 3", "so each group will have 3", "So 3 groups with 2 in each is 7", "so in each group there are 6", "so there are 5 equal groups with 2 in each", "so she has 7 caps, with 2 in each group", "so in each of the 4 groups there are 8", "So the bottom number is 3", "So the top number is 4", "So it is 2", "1/4 of 8 is 3", "So we have 5", "so each group has 1/3 of the caps", "So 3 groups are 1/4 of the caps", "So each equal group has 3 caps", "So 8 shared into 4 groups gives 3"])("an untrue step does not: %s", (step) => expect(workedSceneShows("EQUAL_GROUPS", groups(step))).toBe(false));
  it.each(["So the top number is 2", "So the bottom number is 9", "So the top number is 2 and the bottom number is 9", "So there are 9 caps in all", "So there are 7 caps that are not green", "So 2/9 of the caps are green", "So 2 out of 9 caps are green", "So the green part is 2/9"])("a true step on the way to a fraction counts: %s", (step) => expect(workedSceneShows("SELECTED_OVER_TOTAL", counted(step))).toBe(true));
  it.each(["So the top number is 9", "So the bottom number is 2", "So the bottom number is 7", "So there are 8 caps in all", "So the green part is 2/7", "So the green part is 9/2", "So the answer is 2"])("an untrue one does not: %s", (step) => expect(workedSceneShows("SELECTED_OVER_TOTAL", counted(step))).toBe(false));
  it("the praise of a guided answer is held to the same rule", () => {
    const guided = ar1ReferenceLessonScenes().find((s) => s.id === "s6-guided-d2")!, praise = (onSuccess: string) => ({ ...guided, feedback: { ...guided.feedback, onSuccess } }) as never;
    const m = /(\d+)\/(\d+) of (\d+)/.exec(`${guided.content.body} ${guided.interaction.items![0].prompt}`)!, size = Number(m[3]) / Number(m[2]);
    expect(guidedSceneShows("EQUAL_GROUPS", praise(`Yes, so there are ${size} in each group.`))).toBe(true);
    expect(guidedSceneShows("EQUAL_GROUPS", praise(`Yes, so there are ${size + 1} in each group.`))).toBe(false);
  });
  it.each(["8 ÷ 4 = 2, so there are 3 in each group.", "8 ÷ 4 = 2. So each group is 3 caps.", "8 ÷ 4 = 2. So the answer is 2."])("a wrong step after so is refused: %s", (step) => {
    expect(workedSceneShows("EQUAL_GROUPS", example(`${start} ${step} ${end} 3 × 2 = 6.`))).toBe(false);
  });
  it("a mixed number is not the fraction its digits spell", () => {
    for (const r of [String.raw`$1\frac{3}{14}$`, "1 3/14"]) expect(methodVerified("SELECTED_OVER_TOTAL", { total: 14, selected: 13 }, r)).toBe(false);
    for (const r of [String.raw`$\frac{13}{14}$`, "13 / 14"]) expect(methodVerified("SELECTED_OVER_TOTAL", { total: 14, selected: 13 }, r)).toBe(true);
  });
  it.each([String.raw`$\frac37$`, String.raw`$\tfrac{3}{7}$`, "3 / 7"])("%s in the lesson gives away the answer 3/7", (tex) => {
    expect(checkExampleIndependence("lesson", [{ path: "s", text: `So the fraction is ${tex}.` }], [{ itemId: "q1", text: "There are 7 rulers. 3 are red.", answers: ["3/7"] }])).toHaveLength(1);
  });
  it("a lesson with a command the page cannot show is refused", () => {
    const scenes = ar1ReferenceLessonScenes().map((s, i) => i ? s : { ...s, content: { ...s.content, body: `${s.content.body} ${String.raw`$\boxed{6}$`}` } });
    expect(ev(check("lesson", { scenes } as never, REQ))).toEqual([String.raw`mathematics the page cannot show: \boxed`]);
  });
});
describe("the lesson writer's list", () => {
  it("names every requirement the finished lesson is judged by", () => {
    const text = lessonRequirementRules({ ...REQ, methods: D }).join("\n");
    for (const part of [...AR1_REQUIRED_TERMS, "GUIDED_PRACTICE", "INDEPENDENT_PRACTICE", "closing REVIEW", "ASSESSMENT_HANDOFF", "CONCRETE, then PICTORIAL, then ABSTRACT",
      "At least 2 different MODEL_WORKED_EXAMPLE", "At least 2 GUIDED_PRACTICE", "onStruggle", "Method D1, worked", "Method D2, guided", "b equal groups", "only in the last sentence, to state the final answer"]) expect(text).toContain(part);
  });
});
