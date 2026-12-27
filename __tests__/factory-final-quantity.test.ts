import { expect, it } from "vitest";
import { checkWorkedExamples, workedExampleVerdicts } from "@/lib/content-factory/v2/workedExampleChecker";
type Step = { text: string; tex?: string };
const block = (id: string, problem: string, steps: Step[]) => ({ type: "WORKED_SOLUTION", id, problem, steps });
const lessonWith = (id: string, scenes: { id: string; purpose: string; blocks?: unknown[] }[]) => ({ id, version: "1", contentHash: `h-${id}`,
  payload: { kind: "LESSON", candidate: { scenes: scenes.map((s) => ({ id: s.id, purpose: s.purpose, content: { body: "b" },
    ...(s.blocks ? { teaching: { phase: "DEMONSTRATE", blocks: s.blocks } } : {}) })) } } }) as never;
const one = (b: unknown) => [lessonWith("lesson-1", [{ id: "sc0", purpose: "MODEL_WORKED_EXAMPLE", blocks: [b] }])];
const cases: [string, string, Step[], string][] = [
 ["positive signed", "Calculate 5 - 8", [{tex:"5-8=-3",text:"Subtract."},{text:"The answer is -3."}], "PASS"],
 ["positive mixed", "Calculate 1/2 + 1", [{tex:"1/2+1=3/2",text:"Add."},{text:"The answer is 1 1/2."}], "PASS"],
 ["positive order", "Arrange 2, 4 and 3 in descending order.", [{tex:"4>3>2",text:"Arrange."}], "PASS"],
 ["incorrect order", "Arrange 2, 4 and 3 in descending order.", [{tex:"2<3<4",text:"Arrange."}], "FAIL"],
 ["unverified regrouping", "Calculate 28 + 17", [{tex:"28+17=45",text:"There is no regrouping here."}], "FAIL"],
 ["hundreds omitted", "Calculate 105 + 203", [{tex:"105+203=308",text:"Add the tens of 105 and 203, then the ones: 308."}], "FAIL"],
 ["decimal place omitted", "Calculate 2.5 + 5.5", [{tex:"2.5+5.5=8",text:"Add the tens of 2.5 and 5.5, then the ones: 8."}], "FAIL"],
 ["standalone final formula", "Calculate 5 + 3", [{tex:"5+3=8",text:"Add."},{text:"$7$"}], "FAIL"],
 ["typeset wrong result", "Calculate 5 + 3", [{tex:"5+3=8",text:"Add."},{text:"So $7$."}], "FAIL"],
 ["bare wrong result", "Calculate 5 + 3", [{tex:"5+3=8",text:"Add."},{text:"So",tex:"7"}], "FAIL"],
 ["unsupported algebra", "Calculate 5 + 3", [{tex:"5+3=8",text:"Add."},{text:"So $x$."}], "FAIL"],
 ["negative correct equation", "Calculate 5 + 3", [{tex:"5+3=8",text:"Add."},{text:"It is not true that 5+3=8."}], "FAIL"],
];
it.each(cases)("%s", (id, problem, steps, expected) => {
 const artifacts = one(block("w",problem,steps));
 const result = workedExampleVerdicts({artifacts})[0];
 const gate = checkWorkedExamples({artifacts, authorProviders:["openai"] as never});
 expect(gate.status).toBe(expected);
 expect(result.outcome==="VERIFIED_CORRECT").toBe(expected==="PASS");
});
