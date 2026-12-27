import { describe, expect, it } from "vitest";
import {
  WORKED_EXAMPLE_CHECKER, checkWorkedExamples, evaluateRelations, workedExampleVerdicts,
} from "@/lib/content-factory/v2/workedExampleChecker";
import { checkBlindAnswerVerification } from "@/lib/content-factory/v2/safetyEnforcers";

// Factory worked-example correctness checker (owner 12-10: design + implement before the paid-run gate).
type Step = { text: string; tex?: string };
const block = (id: string, problem: string, steps: Step[]) => ({ type: "WORKED_SOLUTION", id, problem, steps });
const lessonWith = (id: string, scenes: { id: string; purpose: string; blocks?: unknown[] }[]) => ({ id, version: "1", contentHash: `h-${id}`,
  payload: { kind: "LESSON", candidate: { scenes: scenes.map((s) => ({ id: s.id, purpose: s.purpose, content: { body: "b" },
    ...(s.blocks ? { teaching: { phase: "DEMONSTRATE", blocks: s.blocks } } : {}) })) } } }) as never;
const one = (b: unknown, purpose = "MODEL_WORKED_EXAMPLE") => [lessonWith("lesson-1", [{ id: "sc0", purpose, blocks: [b] }])];
const run = (artifacts: never[]) => checkWorkedExamples({ artifacts, authorProviders: ["openai"] as never });

describe("S5 complete claims", () => {
  it.each(["No regrouping.", "There is no regrouping here.", "Start with the larger number."])("requires proof for %s", text => {
    const artifacts = one(block("w", "Calculate 17 + 28", [{text}, {text:"Add.",tex:"17+28=45"}]));
    expect(run(artifacts).status).toBe("FAIL");
  });
  it("requires intermediate results in the stated order", () => {
    const artifacts = one(block("w", "Calculate 24 x 13", [{text:"Multiply.",tex:"24*10=240"}, {text:"Multiply.",tex:"24*3=72"}, {text:"Add.",tex:"240+72=312"}, {text:"First 72, then 240; the answer is 312."}]));
    expect(run(artifacts).status).toBe("FAIL");
  });
  it.each(["8 eclipses 5.", "The answer is 8 unless it is 5.", "Neither result holds.", "The answer is 8. Now reverse it."])("refuses unsupported intermediate prose %s", text => {
    const artifacts = one(block("w", "Calculate 5 + 3", [{text, tex:"5+3=8"}, {text:"The answer is 8."}]));
    expect(workedExampleVerdicts({artifacts})[0].outcome).toBe("UNSUPPORTED_OR_UNVERIFIED");
    expect(run(artifacts).status).toBe("FAIL");
  });
  it("does not let a correct worked example mask unsupported algebra", () => {
    const artifacts = one(block("w", "Calculate 5 + 3", [{text:"Add.", tex:"5+3=8"}]));
    artifacts.push(...one({type:"EQUATION", tex:"x+2=5"}, "EXPLAIN_CONCEPT"));
    expect(workedExampleVerdicts({artifacts}).map(v => v.outcome)).toEqual(["VERIFIED_CORRECT", "UNSUPPORTED_OR_UNVERIFIED"]);
    expect(run(artifacts).status).toBe("FAIL");
  });
});

// Real worked examples already authored in the repository (draft6 subjects / legacy multiplication draft).
const REAL = [
  block("multiply-worked", "24 x 13", [{ text: "Split both factors.", tex: "(20+4)(10+3)" }, { text: "Calculate every rectangle.", tex: "200+60+40+12=312" }, { text: "Regroup as algorithm rows.", tex: "24\\times3+24\\times10=72+240=312" }]),
  block("frac-tex-worked", "Compare $\\frac{3}{4}$ and $\\frac{2}{3}$.", [{ text: "Common denominator.", tex: "\\frac{3}{4}=\\frac{9}{12},\\quad\\frac{2}{3}=\\frac{8}{12}" }, { text: "Compare.", tex: "\\frac{9}{12}>\\frac{8}{12}" }]),
];
// Real problems outside the exact whole-problem grammar (word problems, extra clauses such as "of the same kilogram",
// ordering with no stated direction): 1.3.0 cannot derive the problem
// contract, so they FAIL closed (Atlas 12-10: no trusted solver producer exists yet). Correct arithmetic does not rescue them.
const REAL_WORD = [
  block("fraction-add-worked", "Add 1/2 and 1/3 of the same kilogram.", [{ text: "Rename both amounts in sixths.", tex: "1/2=3/6,\\quad1/3=2/6" }, { text: "Count pieces of the same size; keep the denominator.", tex: "3/6+2/6=5/6" }]),
  block("fraction-compare-worked", "Order 1/2, 2/3 and 3/4.", [{ text: "Use twelfths.", tex: "1/2=6/12,\\quad2/3=8/12,\\quad3/4=9/12" }, { text: "Count equal intervals from zero.", tex: "1/2<2/3<3/4<1" }]),
  block("three-digit-worked", "Find 214 × 3 in parts.", [{ text: "Multiply each place-value quantity.", tex: "214\\times3=(200\\times3)+(10\\times3)+(4\\times3)" }, { text: "Combine.", tex: "600+30+12=642" }, { text: "Regroup.", tex: "600+40+2=642" }]),
  block("units-worked", "An 8 m by 5 m garden needs mulch and fencing.", [{ text: "Area.", tex: "8\\text{ m}\\times5\\text{ m}=40\\text{ m}^2" }, { text: "Perimeter.", tex: "2\\times(8+5)=26\\text{ m}" }]),
];

describe("exact rational relation evaluation", () => {
  it.each([
    ["1/2=3/6", "TRUE"], ["3/6+2/6=5/6", "TRUE"], ["1/2<2/3<3/4<1", "TRUE"], ["\\frac{1}{2}+\\frac{1}{4}=\\frac{3}{4}", "TRUE"],
    ["2^3=8", "TRUE"], ["0.1+0.2=0.3", "TRUE"], ["1{,}000+5=1005", "TRUE"], ["1,000+5=1005", "TRUE"], ["50\\%\\times8=4", "TRUE"],
    ["−3+5=2", "TRUE"], ["7\\div2=3.5", "TRUE"], ["5\\ge5", "TRUE"], ["4\\neq5", "TRUE"],
    ["1/2+1/3=2/5", "FALSE"], ["1/2<1/3", "FALSE"], ["24\\times13=302", "FALSE"], ["1/0=1", "FALSE"],
    ["x+2=5", "UNPARSEABLE"], ["\\sqrt{4}=2", "UNPARSEABLE"], ["3\\approx3.1", "UNPARSEABLE"],
  ])("%s -> %s", (tex, expected) => {
    const r = evaluateRelations(tex);
    const verdict = r.some((x) => x.status === "FALSE") ? "FALSE" : r.some((x) => x.status === "UNPARSEABLE") ? "UNPARSEABLE" : "TRUE";
    expect(verdict).toBe(expected);
  });
  it("a bare expression makes no claim", () => { expect(evaluateRelations("(20+4)(10+3)")).toEqual([]); });
});

describe("worked-example checker", () => {
  it.each(REAL.map((b) => [b.id, b]))("PASSes the real authored example %s deterministically", (_id, b) => {
    const o = run(one(b));
    expect(o.findings).toEqual([]); expect(o.status).toBe("PASS");
  });
  it.each(REAL_WORD.map((b) => [b.id, b]))("1.2.0: the real word problem %s FAILs closed as not interpretable", (_id, b) => {
    expect(run(one(b)).findings).toEqual([`worked_example_problem_not_interpretable:lesson-1:sc0:${b.id}`]);
  });
  it("checks WORKED_SOLUTION blocks in ANY scene, not only MODEL_WORKED_EXAMPLE scenes", () => {
    const bad = block("w", "Add 1/2 and 1/3.", [{ text: "a", tex: "1/2+1/3=2/5" }, { text: "b", tex: "2/5=2/5" }]);
    expect(run(one(bad, "GUIDED_PRACTICE")).findings).toContain("worked_example_step_false:lesson-1:sc0:w:s1");
  });
  it("a FALSE step always FAILs", () => {
    const bad = block("w", "Add 1/2 and 1/3.", [{ text: "a", tex: "1/2=3/6,\\quad1/3=2/6" }, { text: "b", tex: "3/6+2/6=5/12" }]);
    const o = run(one(bad));
    expect(o.status).toBe("FAIL"); expect(o.findings).toContain("worked_example_step_false:lesson-1:sc0:w:s2");
  });
  it("inline $...$ math in step text is checked too", () => {
    const bad = block("w", "Add 2 and 3.", [{ text: "Count on: $2+3=6$." }, { text: "So", tex: "2+3=5" }]);
    expect(run(one(bad)).findings).toContain("worked_example_step_false:lesson-1:sc0:w:s1");
  });
  it("an internally consistent example that solves a DIFFERENT problem is unbound", () => {
    const drift = block("w", "Add 1/2 and 1/3.", [{ text: "a", tex: "1/2=2/4" }, { text: "b", tex: "2/4+1/4=3/4" }]);
    expect(run(one(drift)).findings).toEqual(["worked_example_result_mismatch:lesson-1:sc0:w"]);
  });
  it.each([
    [block("w", "Add 2 and 3.", [{ text: "a", tex: "x+2=5" }, { text: "b", tex: "2+3=5" }]), "worked_example_step_unparseable:lesson-1:sc0:w:s1"],
    [block("w", "Add one half and one quarter.", [{ text: "Rename one half as two quarters." }, { text: "Count quarters." }]), "worked_example_no_verified_relation:lesson-1:sc0:w"],
    [block("w", "Add one half and one quarter.", [{ text: "a", tex: "\\frac{1}{2}=\\frac{2}{4}" }, { text: "b", tex: "\\frac{2}{4}+\\frac{1}{4}=\\frac{3}{4}" }]), "worked_example_problem_not_determinable:lesson-1:sc0:w"],
  ])("FAILs closed when not deterministically verifiable %#", (b, finding) => {
    const o = run(one(b)); expect(o.status).toBe("FAIL"); expect(o.findings).toContain(finding);
  });
  it("a MODEL_WORKED_EXAMPLE scene with no structured WORKED_SOLUTION is unverifiable", () => {
    const o = run([lessonWith("lesson-1", [{ id: "sc0", purpose: "MODEL_WORKED_EXAMPLE" }])]);
    expect(o.findings).toEqual(["worked_example_unstructured:lesson-1:sc0"]);
  });

  it("1.2.0: caller-supplied attestations are NOT accepted - a not-determinable example still FAILs", () => {
    const words = block("w", "Add one half and one quarter.", [{ text: "Rename one half as two quarters." }, { text: "Count quarters." }]);
    const o = checkWorkedExamples({ artifacts: one(words), authorProviders: ["openai"] as never,
      attestations: [{ exampleKey: "lesson-1:sc0:w", contentHash: "h", verdict: "CORRECT", provider: "anthropic" }] } as never);
    expect(o.status).toBe("FAIL"); expect(o.findings).toContain("worked_example_problem_not_determinable:lesson-1:sc0:w");
  });

  it("findings and evidence carry ids and counts only, never example text", () => {
    const bad = block("w", "Add 1/2 and 1/3 of the kola.", [{ text: "a", tex: "1/2+1/3=2/5" }, { text: "b", tex: "2/5=2/5" }]);
    const s = JSON.stringify(run(one(bad)));
    expect(s).not.toContain("kola"); expect(s).not.toContain("2/5");
  });
  it("is versioned and deterministic", () => {
    const a = run(one(REAL[0])), b = run(one(REAL[0]));
    expect(a.checker).toBe(WORKED_EXAMPLE_CHECKER.id); expect(a.evidenceHash).toBe(b.evidenceHash);
  });
});

describe("S5 now uses the worked-example checker (replaces the blanket worked_example_unverified)", () => {
  const ok = { keyedItemsMin: 3, reviewEvidence: [{ solver: { agreed: 5, keyed: 5 } }], authorProviders: ["openai"] as never[], solverProvider: "anthropic" as never };
  it("PASSes keyed agreement plus a deterministically verified worked example", () => {
    expect(checkBlindAnswerVerification({ ...ok, artifacts: one(REAL[0]) }).status).toBe("PASS");
  });
  it("FAILs the whole S5 stage when a worked example is wrong", () => {
    const bad = block("w", "Add 1/2 and 1/3.", [{ text: "a", tex: "1/2+1/3=2/5" }, { text: "b", tex: "2/5=2/5" }]);
    const o = checkBlindAnswerVerification({ ...ok, artifacts: one(bad) });
    expect(o.status).toBe("FAIL"); expect(o.findings).toContain("worked_example_step_false:lesson-1:sc0:w:s1");
  });
});

// T1 INTERIM probes of 92aff617 (WE-1..WE-4), RED first in the successor.
describe("T1 interim findings WE-1..WE-4", () => {
  const verdict = (tex: string) => { const r = evaluateRelations(tex);
    return r.some((x) => x.status === "FALSE") ? "FALSE" : r.some((x) => x.status === "UNPARSEABLE") ? "UNPARSEABLE" : r.length ? "TRUE" : "NONE"; };
  it.each([
    ["2\\frac{1}{2}=\\frac{5}{2}", "TRUE"], ["2\\frac{1}{2}=1", "FALSE"], ["-2\\frac{1}{2}=-\\frac{5}{2}", "TRUE"],
    ["3\\times2\\frac{1}{2}=7\\frac{1}{2}", "TRUE"],
  ])("WE-1 mixed numbers: %s -> %s", (tex, v) => { expect(verdict(tex)).toBe(v); });
  it("WE-1 a mixed number in the problem binds to its value", () => {
    const b = block("w", "Add $1\\frac{1}{2}$ and $\\frac{3}{4}$.", [{ text: "a", tex: "1\\frac{1}{2}=\\frac{6}{4}" }, { text: "b", tex: "\\frac{6}{4}+\\frac{3}{4}=\\frac{9}{4}" }]);
    expect(run(one(b)).findings).toEqual([]);
  });
  it.each([["-2^2=-4", "TRUE"], ["-2^2=4", "FALSE"], ["(-2)^2=4", "TRUE"]])("WE-4 precedence: %s -> %s", (tex, v) => { expect(verdict(tex)).toBe(v); });
  it("WE-1 '7x8' reads x between digits as times", () => { expect(verdict("7x8=56")).toBe("TRUE"); });
  it("WE-2 a wrong final answer in prose FAILs", () => {
    const b = block("w", "Subtract 3/8 from 1.", [{ text: "Whole cake.", tex: "1=8/8" }, { text: "Subtract.", tex: "8/8-3/8=5/8" }, { text: "So Amina has 4/8 of the cake left." }]);
    expect(run(one(b)).findings).toEqual(["worked_example_prose_answer_mismatch:lesson-1:sc0:w", "worked_example_prose_result_disagreement:lesson-1:sc0:w"]);
  });
  it("WE-2 the correct final answer in prose PASSes", () => {
    const b = block("w", "Subtract 3/8 from 1.", [{ text: "Whole cake.", tex: "1=8/8" }, { text: "Subtract.", tex: "8/8-3/8=5/8" }, { text: "So Amina has 5/8 of the cake left." }]);
    expect(run(one(b)).findings).toEqual([]);
  });
  it("WE-2 plain-text arithmetic in a step is evaluated", () => {
    const b = block("w", "Add 3/6 and 2/6.", [{ text: "Same size pieces: 3/6 + 2/6 = 5/12." }, { text: "Done", tex: "3/6+2/6=5/6" }]);
    expect(run(one(b)).findings).toContain("worked_example_step_false:lesson-1:sc0:w:s1");
  });
  it("WE-3 STEP_REVEAL is a worked example and is checked", () => {
    const sr = { type: "STEP_REVEAL", id: "sr", question: "What is 7 x 8?", steps: [{ text: "7 x 8 = 54" }] };
    expect(run(one(sr, "GUIDED_PRACTICE")).findings).toContain("worked_example_step_false:lesson-1:sc0:sr:s1");
    const ok = { type: "STEP_REVEAL", id: "sr", question: "What is 7 x 8?", steps: [{ text: "7 x 8 = 56" }] };
    expect(run(one(ok, "GUIDED_PRACTICE")).findings).toEqual([]);
  });
  it("WE-3 EQUATION blocks refuse false and unsupported claims", () => {
    expect(run(one({ type: "EQUATION", tex: "3+4=8" }, "EXPLAIN_CONCEPT")).findings).toEqual(["math_relation_false:lesson-1:sc0:eq0"]);
    for (const tex of ["A=l\\times w", "x+2=5"]) {
      const artifacts = one({ type: "EQUATION", tex }, "EXPLAIN_CONCEPT");
      expect(run(artifacts).status).toBe("FAIL");
      expect(workedExampleVerdicts({ artifacts })[0].outcome).toBe("UNSUPPORTED_OR_UNVERIFIED");
    }
    expect(run(one({ type: "EQUATION", tex: "3+4=7" }, "EXPLAIN_CONCEPT")).findings).toEqual([]);
  });
  it("WE-3 MISTAKE_ANALYSIS stays excluded (its attempt is deliberately wrong)", () => {
    const ma = { type: "MISTAKE_ANALYSIS", id: "ma", problem: "1/2+1/3", attempt: { name: "Kebeh", steps: ["1/2+1/3=2/5"] } };
    expect(run(one(ma, "ADDRESS_MISCONCEPTION")).findings).toEqual([]);
  });
});

// Atlas combined factory REVISE 12-10: problem/terminal-answer binding controls (RED on 5d30dcc8).
describe("1.2.0 problem contract + terminal answer (Atlas P1)", () => {
  const ex = (problem: string, steps: Step[]) => run(one(block("w", problem, steps)));
  const t = (tex: string): Step => ({ text: "Synthetic test step.", tex });
  it.each([
    ["Calculate 24 + 13", [t("24+13=37")], []],
    ["Calculate 24 + 13", [t("24+13=38")], ["worked_example_step_false:lesson-1:sc0:w:s1"]],
    ["Calculate 24 + 13", [t("24-13=11")], ["worked_example_result_mismatch:lesson-1:sc0:w"]],
    ["Calculate 24 + 13", [t("24;13;1=1")], ["worked_example_result_mismatch:lesson-1:sc0:w"]],
    ["Calculate 24 + 13", [t("24+13=37"), t("37+5=42")], ["worked_example_result_mismatch:lesson-1:sc0:w"]],
    ["Calculate 24 + 13", [t("24+13=37"), { text: "So the answer is 36." }], ["worked_example_prose_result_disagreement:lesson-1:sc0:w"]],
    ["Calculate 24 + 13", [t("24+13=37"), { text: "So the answer is 37." }], []],
    ["Subtract 13 from 24.", [t("24-13=11")], []],
    ["Multiply 6 by 7.", [t("6\\times7=42")], []],
    ["Divide 12 by 4.", [t("12\\div4=3")], []],
    ["Divide 12 by 4.", [t("4\\div12=1/3")], ["worked_example_result_mismatch:lesson-1:sc0:w"]],
    ["Find 1/4 of 8 counters.", [t("8\\div4=2"), t("1/4\\times8=2")], []],
    ["Find $\\frac{3}{4}$ of 12 kola nuts.", [t("12\\div4=3"), t("3\\times3=9")], []],
    ["Find 1/4 of 8 counters.", [t("8\\div4=2"), t("2\\times4=8")], ["worked_example_result_mismatch:lesson-1:sc0:w"]],
    ["Order 1/2, 2/3 and 3/4.", [t("1/2<2/3")], ["worked_example_problem_not_interpretable:lesson-1:sc0:w"]],
    ["Add 2 and 3, then multiply by 4.", [t("2+3=5"), t("5\\times4=20")], ["worked_example_problem_not_interpretable:lesson-1:sc0:w"]],
    ["Find 2 + 3 and 4 + 5.", [t("2+3=5"), t("4+5=9")], ["worked_example_problem_not_interpretable:lesson-1:sc0:w"]],
  ])("%s / %j", (problem, steps, findings) => {
    const o = ex(problem as string, steps as Step[]);
    if ((findings as string[]).length === 0) expect(o.findings).toEqual([]);
    else expect(o.findings).toEqual(expect.arrayContaining(findings as string[]));
    expect(o.status).toBe((findings as string[]).length ? "FAIL" : "PASS");
  });
});

// Atlas + T2 REVISE 12-11 on 7e192292: whole-problem grammar, signed operands, bound final answer, ordering direction.
describe("1.3.0 whole-problem contract (Atlas/T2 12-11 negatives are PERMANENT controls)", () => {
  const ex = (problem: string, steps: Step[]) => run(one(block("w", problem, steps)));
  const t = (tex: string): Step => ({ text: "Synthetic test step.", tex });
  const p = (text: string): Step => ({ text });
  const NI = "worked_example_problem_not_interpretable:lesson-1:sc0:w";
  const RM = "worked_example_result_mismatch:lesson-1:sc0:w";
  const PA = "worked_example_prose_answer_mismatch:lesson-1:sc0:w";
  const AMB = "worked_example_prose_answer_ambiguous:lesson-1:sc0:w";
  const CU = "worked_example_comparison_unbound:lesson-1:sc0:w";
  const CD = "worked_example_comparison_direction_false:lesson-1:sc0:w";
  it.each([
    // Atlas 12-11
    ["Calculate 24 + 13, then multiply the result by 2", [t("24+13=37"), p("The answer is 37.")], [NI]],
    ["Calculate -5 + 2", [t("5+2=7"), p("The answer is 7.")], [RM]],
    ["Calculate 24 + 13", [t("24+13=37"), p("The answer is 24.")], [PA]],
    ["Arrange 2, 5, 9 in descending order", [t("2<5<9")], [CD]],
    // T2 12-11
    ["Calculate 24 + 13", [t("24+13=37"), p("The answer is 24")], [PA]],
    ["Find 3/4 of 12.", [t("12/4=3"), t("3*3=9"), p("The answer is 12")], [PA]],
    ["Subtract 2 + 3 from 20", [t("2+3=5"), p("The answer is 5.")], [NI]],
    ["Calculate 2 + 3, then double the result", [t("2+3=5")], [NI]],
    ["Arrange 2, 3, 4 in descending order", [t("2<3<4")], [CD]],
    ["Calculate 24 + 13 if it is not raining", [t("24+13=37")], [NI]],
    ["Do not calculate 24 + 13", [t("24+13=37")], [NI]],
    ["Find 1/4 of 8 counters.", [t("8/4=2"), p("So the group has 8 counters.")], [AMB]],
    ["Which is greater, 2/3 or 3/4?", [t("8/12<9/12")], [NI]],
    ["Order 1/2, 2/3 and 3/4.", [t("1/2<2/3<3/4")], [NI]],
    // positives
    ["Calculate -5 + 2", [t("-5+2=-3")], []],
    ["What is 7 x 8?", [t("7\\times8=56")], []],
    ["Calculate 24 + 13", [t("24+13=37"), p("So 24 plus 13 is 37.")], []],
    ["Calculate 24 + 13", [t("20+10=30"), t("4+3=7"), t("30+7=37"), p("Add the tens of 24 and 13, then the ones: 37.")], []],
    ["Find 3/4 of 12.", [t("12/4=3"), t("3*3=9"), p("The answer is 9.")], []],
    ["Arrange 2, 5, 9 in descending order.", [t("9>5>2")], []],
    ["Arrange 9, 2, 5 in ascending order.", [t("2<5<9")], []],
    // 1.3.1 (T1 P2-a): the benchmark "<1" is a value outside the problem -> UNVERIFIED, not VERIFIED
    ["Order 1/2, 2/3 and 3/4 from least to greatest.", [t("1/2<2/3<3/4<1")], ["worked_example_comparison_extraneous_value:lesson-1:sc0:w"]],
    ["Order 1/2, 2/3 and 3/4 from least to greatest.", [t("1/2<2/3<3/4")], []],
    ["Order 1/2, 2/3 and 3/4 from least to greatest.", [t("1/2<2/3")], [CU]],
    ["Order 2, 2 and 5 from least to greatest.", [t("2<=2<5")], []],
    ["Order 2, 2 and 5 from least to greatest.", [t("2<5")], [CU]],
    ["Compare 3/4 and 2/3.", [t("9/12>8/12"), t("3/4>2/3")], []],
    ["Add -5 and 2.", [t("-5+2=-3")], []],
  ])("%s / %j", (problem, steps, findings) => {
    const o = ex(problem as string, steps as Step[]);
    if ((findings as string[]).length === 0) expect(o.findings).toEqual([]);
    else expect(o.findings).toEqual(expect.arrayContaining(findings as string[]));
    expect(o.status).toBe((findings as string[]).length ? "FAIL" : "PASS");
  });
});

// Owner 12-11: correct content that cannot be machine-verified is UNVERIFIED (ineligible), never labelled false.
describe("per-example verdicts", () => {
  it.each([
    [REAL_WORD[0], "UNVERIFIED"], [REAL_WORD[1], "UNVERIFIED"], [REAL_WORD[2], "UNVERIFIED"], [REAL_WORD[3], "UNVERIFIED"],
    [REAL[0], "VERIFIED"],
    [block("w", "Calculate 24 + 13", [{ text: "s", tex: "24+13=38" }]), "INCORRECT"],
    [block("w", "Calculate 24 + 13", [{ text: "s", tex: "24-13=11" }]), "INCORRECT"],
    [block("w", "Calculate 24 + 13", [{ text: "s", tex: "24+13=37" }, { text: "The answer is 24." }]), "INCORRECT"],
    [block("w", "Find 1/4 of 8 counters.", [{ text: "s", tex: "8/4=2" }, { text: "So the group has 8 counters." }]), "UNVERIFIED"],
  ])("%#: %s", (b, verdict) => {
    const v = workedExampleVerdicts({ artifacts: one(b) });
    expect(v.map((x) => x.verdict)).toEqual([verdict]);
    expect(run(one(b)).status).toBe(verdict === "VERIFIED" ? "PASS" : "FAIL");
  });
});

// T1 independent probe of a68b9488 (12-11): P1-a, P1-b, P2-a..c. INCORRECT only for PROVEN contradictions; unread prose is
// UNVERIFIED, never silently VERIFIED.
describe("T1 a68b9488 probe: verdict boundary", () => {
  const v = (problem: string, steps: Step[]) => workedExampleVerdicts({ artifacts: one(block("w", problem, steps)) })[0];
  const t = (tex: string): Step => ({ text: "Synthetic test step.", tex });
  const p = (text: string): Step => ({ text });
  it.each([
    ["P1-a wrong answer in words", "Calculate 5 + 3", [t("5+3=8"), p("The answer is seven.")], "INCORRECT"],
    ["right answer in words", "Calculate 5 + 3", [t("5+3=8"), p("The answer is eight.")], "VERIFIED"],
    ["compound number word", "Calculate 20 + 1", [t("20+1=21"), p("The answer is twenty-one.")], "VERIFIED"],
    ["unparsed number word", "Calculate 1/2 + 1/2", [t("1/2+1/2=1"), p("Two halves make one whole.")], "UNVERIFIED"],
    ["P1-b wrong compare conclusion", "Compare 3/4 and 2/3.", [t("9/12>8/12"), p("So 2/3 is greater.")], "INCORRECT"],
    ["right compare conclusion", "Compare 3/4 and 2/3.", [t("9/12>8/12"), p("So 3/4 is greater than 2/3.")], "VERIFIED"],
    ["false 'than' claim", "Compare 3/4 and 2/3.", [t("9/12>8/12"), p("So 3/4 is less than 2/3.")], "INCORRECT"],
    ["unbound comparison wording", "Compare 3/4 and 2/3.", [t("9/12>8/12"), p("The bigger slice wins for 3/4 here.")], "UNVERIFIED"],
    ["P2-a extra value in ordering", "Arrange 5, 3 and 9 in ascending order.", [t("3<5<9<10")], "UNVERIFIED"],
    // 1.4.2: a true chain that omits a value is unsupported, not false (T1 defect-class P2); it still blocks.
    ["missing value in ordering", "Arrange 5, 3 and 9 in ascending order.", [t("3<5")], "UNVERIFIED"],
    ["wrong direction in ordering", "Arrange 5, 3 and 9 in ascending order.", [t("9>5>3")], "INCORRECT"],
    ["P2-b mixed number answer", "Calculate 1/2 + 1", [t("1/2+1=3/2"), p("The answer is 1 1/2.")], "VERIFIED"],
    ["wrong mixed number answer", "Calculate 1/2 + 1", [t("1/2+1=3/2"), p("The answer is 2 1/2.")], "INCORRECT"],
    ["P2-c intermediates beside the final", "Calculate 24 x 13", [t("24\\times10=240"), t("24\\times3=72"), t("240+72=312"), p("First 240, then 72; the answer is 312.")], "VERIFIED"],
    ["intermediate alone as the conclusion", "Calculate 24 x 13", [t("24\\times10=240"), t("24\\times3=72"), t("240+72=312"), p("So we get 240.")], "UNVERIFIED"],
    ["stray unrelated numeral", "Calculate 24 + 13", [t("24+13=37"), p("We get 37 after 99 tries.")], "UNVERIFIED"],
  ])("%s", (_n, problem, steps, verdict) => {
    expect(v(problem as string, steps as Step[]).verdict).toBe(verdict);
    expect(run(one(block("w", problem as string, steps as Step[]))).status).toBe(verdict === "VERIFIED" ? "PASS" : "FAIL");
  });
});

// T1 re-probe of 71d88ebb (12-11): R2-1 negation, R2-2 non-final comparison claims, R2-3..5 partly-read number words.
describe("T1 71d88ebb re-probe: negation, step claims, unread number words", () => {
  const v = (problem: string, steps: Step[]) => workedExampleVerdicts({ artifacts: one(block("w", problem, steps)) })[0];
  const t = (tex: string): Step => ({ text: "Synthetic test step.", tex });
  const p = (text: string): Step => ({ text });
  it.each([
    ["R2-1 negated answer", "Calculate 5 + 3", [t("5+3=8"), p("The answer is not 8.")], "UNVERIFIED"],
    ["negated contraction", "Calculate 5 + 3", [t("5+3=8"), p("It isn't 8.")], "UNVERIFIED"],
    ["wrong answer still proven", "Calculate 5 + 3", [t("5+3=8"), p("The answer is 7.")], "INCORRECT"],
    ["R2-2 false claim in a non-final step", "Compare 3/4 and 2/3.", [p("Note that 8/12 is greater than 9/12."), t("9/12>8/12"), p("So 3/4 is greater than 2/3.")], "INCORRECT"],
    ["true claim in a non-final step", "Compare 3/4 and 2/3.", [p("Note that 9/12 is greater than 8/12."), t("9/12>8/12"), p("So 3/4 is greater than 2/3.")], "VERIFIED"],
    ["negated claim in a non-final step", "Compare 3/4 and 2/3.", [p("Note that 8/12 is not greater than 9/12."), t("9/12>8/12"), p("So 3/4 is greater than 2/3.")], "UNVERIFIED"],
    ["false step claim on EVALUATE", "Calculate 5 + 3", [p("Remember 3 is greater than 5."), t("5+3=8"), p("The answer is 8.")], "INCORRECT"],
    ["comparison words with no numeric claim", "Calculate 5 + 3", [p("Start with the larger number."), t("5+3=8"), p("The answer is 8.")], "VERIFIED"],
    ["R2-3 one half", "Calculate 1/4 + 1/4", [t("1/4+1/4=1/2"), p("The answer is one half.")], "UNVERIFIED"],
    ["R2-4 one and a half", "Calculate 1 + 1/2", [t("1+1/2=3/2"), p("The answer is one and a half.")], "UNVERIFIED"],
    ["R2-5 one hundred twenty-one", "Calculate 100 + 21", [t("100+21=121"), p("The answer is one hundred twenty-one.")], "UNVERIFIED"],
    ["wrong unread number word is not PASS", "Calculate 100 + 21", [t("100+21=121"), p("The answer is two hundred.")], "UNVERIFIED"],
  ])("%s", (_n, problem, steps, verdict) => {
    expect(v(problem as string, steps as Step[]).verdict).toBe(verdict);
    expect(run(one(block("w", problem as string, steps as Step[]))).status).toBe(verdict === "VERIFIED" ? "PASS" : "FAIL");
  });
});

// T1 round 3 on 3b5bf262 (12-11): deny-by-default. 11 false PASSes -> never VERIFIED; correct verbal arithmetic still binds.
describe("T1 3b5bf262 round 3: deny-by-default prose claims", () => {
  const v = (problem: string, steps: Step[]) => workedExampleVerdicts({ artifacts: one(block("w", problem, steps)) })[0].verdict;
  const t = (tex: string): Step => ({ text: "Synthetic test step.", tex });
  const p = (text: string): Step => ({ text });
  const C = "Compare 3/4 and 2/3.", CT = t("9/12>8/12"), CF = p("So 3/4 is greater than 2/3.");
  it.each([
    ["(a) exceeds", [p("Note that 8/12 exceeds 9/12."), CT, CF]],
    ["(a) is the greater", [p("Here 8/12 is the greater fraction."), CT, CF]],
    ["(a) are equal", [p("8/12 and 9/12 are equal."), CT, CF]],
    ["(a) greater than or equal to", [p("8/12 is greater than or equal to 9/12."), CT, CF]],
    ["(a) the greater number is", [p("The greater number is 8/12."), CT, CF]],
    ["(a) missing is", [p("8/12 greater than 9/12."), CT, CF]],
    ["(b) number words compare", [p("Remember two is greater than three."), CT, CF]],
    ["(c) final wins", [CT, p("So 2/3 wins.")]],
    ["hardly", [CT, p("So 3/4 is greater than 2/3, hardly 8/12.")]],
  ])("%s is never VERIFIED", (_n, steps) => expect(v(C, steps as Step[])).not.toBe("VERIFIED"));
  it("(b) Five and three make nine -> INCORRECT", () =>
    expect(v("Calculate 5 + 3", [p("Five and three make nine."), t("5+3=8"), p("The answer is 8.")])).toBe("INCORRECT"));
  it("hardly 8 as the final answer is never VERIFIED", () =>
    expect(v("Calculate 5 + 3", [t("5+3=8"), p("The answer is hardly 8.")])).not.toBe("VERIFIED"));
  it.each([
    ["multiply ... to get", "Calculate 24 x 13", [p("Multiply 24 by 10 to get 240."), p("Multiply 24 by 3 to get 72."), t("240+72=312"), p("The answer is 312.")], "VERIFIED"],
    ["false multiply ... to get", "Calculate 24 x 13", [p("Multiply 24 by 10 to get 250."), t("24\\times10=240"), t("24\\times3=72"), t("240+72=312"), p("The answer is 312.")], "INCORRECT"],
    ["words make", "Calculate 5 + 3", [p("Five and three make eight."), t("5+3=8"), p("The answer is 8.")], "VERIFIED"],
    ["single labelled value", "Calculate 24 x 13", [t("24\\times10=240"), p("The tens part is 240."), t("24\\times3=72"), t("240+72=312"), p("The answer is 312.")], "VERIFIED"],
    ["unbound two-value result", "Calculate 24 x 13", [t("24\\times10=240"), p("Then 240 and 72 is the plan."), t("24\\times3=72"), t("240+72=312"), p("The answer is 312.")], "UNVERIFIED"],
    ["true than-claim mid step", C, [p("Note that 9/12 is greater than 8/12."), CT, CF], "VERIFIED"],
  ])("%s", (_n, problem, steps, verdict) => expect(v(problem as string, steps as Step[])).toBe(verdict));
});

// T1 defect-class P2 on 9eea14a1 (12-13): a true extra symbolic comparison is unsupported at worst, never INCORRECT.
describe("1.4.2: true side comparisons are never INCORRECT", () => {
  const v = (problem: string, steps: Step[]) => workedExampleVerdicts({ artifacts: one(block("w", problem, steps)) })[0].verdict;
  it.each([
    ["Since 3 > 2, 3/4 is greater than 2/3."],
    ["0.75 > 0.5. So 3/4 is greater than 2/3."],
  ])("%s", (final) => expect(v("Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: final }])).not.toBe("INCORRECT"));
});
