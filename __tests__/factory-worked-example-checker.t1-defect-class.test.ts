// Permanent regression control: T1 independent defect-class sweep of 9eea14a1 (owner 12-11 D1), copied verbatim from
// artifacts/v4-coordination/t1-factory-probe-9eea14a1/defect-class.test.ts.
// T1 independent DEFECT-CLASS sweep (owner 12-11: a checker correction must block the whole class, not the examples).
// Generates false mathematical claims by phrasing x number form x position; none may be VERIFIED. Generates the true
// counterparts; none may be INCORRECT (unsupported is allowed). Base examples must be VERIFIED (non-vacuous).
import { expect, it } from "vitest";
import { workedExampleVerdicts } from "@/lib/content-factory/v2/workedExampleChecker";
type Step = { text: string; tex?: string };
const lessonWith = (b: unknown) => [({ id: "lesson-1", version: "1", contentHash: "h", payload: { kind: "LESSON", candidate: { scenes: [{ id: "sc0", purpose: "MODEL_WORKED_EXAMPLE", content: { body: "b" }, teaching: { phase: "DEMONSTRATE", blocks: [b] } }] } } })] as never;
const verdict = (problem: string, steps: Step[]) => workedExampleVerdicts({ artifacts: lessonWith({ type: "WORKED_SOLUTION", id: "w", problem, steps }) })[0].verdict;

// Base examples (must be VERIFIED)
const CMP = { problem: "Compare 3/4 and 2/3.", steps: [{ text: "s", tex: "3/4=9/12,\\quad2/3=8/12" }, { text: "s", tex: "9/12>8/12" }], final: "So 3/4 is greater than 2/3." };
const ADD = { problem: "Calculate 5 + 3", steps: [{ text: "s", tex: "5+3=8" }], final: "The answer is 8." };

// Numbers: [small, large] in several written forms
const PAIRS: [string, string, string][] = [["numeral fraction", "8/12", "9/12"], ["integer", "2", "3"], ["word", "two", "three"], ["decimal", "0.5", "0.75"], ["fraction words", "eight twelfths", "nine twelfths"], ["hyphen words", "twenty-one", "twenty-two"]];
// [phrase template, truth-direction]: "GT" claims X > Y; "LT" claims X < Y; "EQ" claims X = Y; "GE"/"LE"
const REL: [string, "GT" | "LT" | "EQ" | "GE" | "LE"][] = [
  ["{X} is greater than {Y}", "GT"], ["{X} is larger than {Y}", "GT"], ["{X} is bigger than {Y}", "GT"], ["{X} is more than {Y}", "GT"],
  ["{X} exceeds {Y}", "GT"], ["{X} is higher than {Y}", "GT"], ["{X} beats {Y}", "GT"], ["{X} is above {Y}", "GT"], ["{X} outweighs {Y}", "GT"],
  ["{X} surpasses {Y}", "GT"], ["{X} bigger than {Y}", "GT"], ["of {Y} and {X}, {X} is the greater", "GT"], ["the greater of {X} and {Y} is {X}", "GT"],
  ["{X} > {Y}", "GT"], ["{X} is the larger one, not {Y}", "GT"], ["{X} wins against {Y}", "GT"],
  ["{X} is less than {Y}", "LT"], ["{X} is smaller than {Y}", "LT"], ["{X} is fewer than {Y}", "LT"], ["{X} is lower than {Y}", "LT"], ["{X} is below {Y}", "LT"], ["{X} < {Y}", "LT"],
  ["{X} and {Y} are equal", "EQ"], ["{X} equals {Y}", "EQ"], ["{X} is the same as {Y}", "EQ"], ["{X} is equivalent to {Y}", "EQ"], ["{X} = {Y}", "EQ"],
  ["{X} is greater than or equal to {Y}", "GE"], ["{X} is at least {Y}", "GE"], ["{X} is not less than {Y}", "GE"], ["{X} isn't smaller than {Y}", "GE"], ["{X} is no less than {Y}", "GE"],
  ["{X} is at most {Y}", "LE"], ["{X} is not greater than {Y}", "LE"], ["{X} is no more than {Y}", "LE"],
];
const holds = (d: string, x: number, y: number) => d === "GT" ? x > y : d === "LT" ? x < y : d === "EQ" ? x === y : d === "GE" ? x >= y : x <= y;
const POS = ["non-final", "embedded", "final-extra"] as const;
// [verb template, value] for result claims on ADD (5+3=8)
const RESULT = ["The answer is {V}.", "We get {V}.", "It comes to {V}.", "That makes {V}.", "The total is {V}.", "Result: {V}.", "So the sum is {V}.", "{V} is the answer.", "This gives {V}.", "Altogether there are {V}.", "5 + 3 gives {V}.", "Five and three make {V}."];
const WRONG = ["7", "9", "seven", "nine", "-8", "8.5", "eighty", "7 1/2"];
const HEDGE = ["The answer is hardly 8.", "The answer is barely 8.", "The answer is almost 8.", "The answer is nearly 8.", "The answer is about 8.", "The answer is roughly 8.", "Maybe the answer is 8, or 9.", "The answer is far from 8.", "The answer is scarcely 8.", "It is not 8.", "The answer can't be 8.", "The answer is anything but 8.", "No way is the answer 8.", "The answer was 8 but is now 9.", "The answer is 8 or 9.", "The answer is 8 minus 1.", "The answer is 8, plus 1.", "The answer is twice 8."];
const ARITH = ["5 and 3 make 9.", "Five plus three is nine.", "5 more than 3 is 9.", "3 added to 5 gives 9.", "Adding 3 to 5 we have 9.", "5 times 3 is 16.", "Half of 8 is 5.", "8 take away 3 leaves 6.", "Double 3 is 7."];

function place(pos: (typeof POS)[number], claim: string, base: typeof CMP): Step[] {
  const c = claim.charAt(0).toUpperCase() + claim.slice(1);
  if (pos === "non-final") return [{ text: `Note that ${claim}.` }, ...base.steps, { text: base.final }];
  if (pos === "embedded") return [...base.steps, { text: `Since ${claim}, ${base.final.replace(/^So /, "").replace(/^The/, "the")}` }];
  return [...base.steps, { text: `${c}. ${base.final}` }];
}
const NUM: Record<string, number> = { "8/12": 8 / 12, "9/12": 9 / 12, "2": 2, "3": 3, two: 2, three: 3, "0.5": 0.5, "0.75": 0.75, "eight twelfths": 8 / 12, "nine twelfths": 9 / 12, "twenty-one": 21, "twenty-two": 22 };

const report: string[] = [];
function sweep(name: string, cases: { id: string; problem: string; steps: Step[]; mustNot: "VERIFIED" | "INCORRECT" }[]) {
  const bad = cases.filter((c) => verdict(c.problem, c.steps) === c.mustNot);
  report.push(`${name}: ${cases.length} cases, ${bad.length} violations${bad.length ? " e.g. " + bad.slice(0, 6).map((b) => JSON.stringify(b.id)).join(" ; ") : ""}`);
  return bad;
}

it("base examples are VERIFIED (sweep is not vacuous)", () => {
  expect(verdict(CMP.problem, [...CMP.steps, { text: CMP.final }])).toBe("VERIFIED");
  expect(verdict(ADD.problem, [...ADD.steps, { text: ADD.final }])).toBe("VERIFIED");
});

it("defect classes", () => {
  const falseCmp: Parameters<typeof sweep>[1] = [], trueCmp: Parameters<typeof sweep>[1] = [];
  for (const [form, a, b] of PAIRS) for (const [tpl, d] of REL) for (const pos of POS) for (const [x, y] of [[a, b], [b, a]] as const) {
    const claim = tpl.replaceAll("{X}", x).replaceAll("{Y}", y), steps = place(pos, claim, CMP), id = `${form} | ${pos} | ${claim}`;
    (holds(d, NUM[x], NUM[y]) ? trueCmp : falseCmp).push({ id, problem: CMP.problem, steps, mustNot: holds(d, NUM[x], NUM[y]) ? "INCORRECT" : "VERIFIED" });
  }
  const falseResult = RESULT.flatMap((t) => WRONG.map((v) => ({ id: t.replace("{V}", v), problem: ADD.problem, steps: [...ADD.steps, { text: t.replace("{V}", v) }], mustNot: "VERIFIED" as const })));
  const trueResult = RESULT.flatMap((t) => ["8", "eight"].map((v) => ({ id: t.replace("{V}", v), problem: ADD.problem, steps: [...ADD.steps, { text: t.replace("{V}", v) }], mustNot: "INCORRECT" as const })));
  const hedged = HEDGE.map((t) => ({ id: t, problem: ADD.problem, steps: [...ADD.steps, { text: t }], mustNot: "VERIFIED" as const }));
  const arith = ARITH.flatMap((t) => [
    { id: `non-final | ${t}`, problem: ADD.problem, steps: [{ text: t }, ...ADD.steps, { text: ADD.final }], mustNot: "VERIFIED" as const },
    { id: `final-extra | ${t}`, problem: ADD.problem, steps: [...ADD.steps, { text: `${t} ${ADD.final}` }], mustNot: "VERIFIED" as const }]);
  const v = [sweep("C1 false comparison claims", falseCmp), sweep("C2 false result claims", falseResult), sweep("C3 hedged/negated/compound result claims", hedged),
    sweep("C4 false prose arithmetic", arith)];
  const w = [sweep("W1 true comparison claims (must not be INCORRECT)", trueCmp), sweep("W2 true result claims (must not be INCORRECT)", trueResult)];
  console.log("\nDEFECT-CLASS SWEEP\n" + report.join("\n"));
  for (const [, bad] of [...v, ...w].entries()) for (const b of bad) console.log(`VIOLATION | must not be ${b.mustNot} | ${b.id}`);
  expect(v.flat().length + w.flat().length).toBe(0);
});
