import { expect, it } from "vitest";
import { checkWorkedExamples, workedExampleVerdicts } from "@/lib/content-factory/v2/workedExampleChecker";
type Step = { text: string; tex?: string };
const block = (id: string, problem: string, steps: Step[]) => ({ type: "WORKED_SOLUTION", id, problem, steps });
const lessonWith = (id: string, scenes: { id: string; purpose: string; blocks?: unknown[] }[]) => ({ id, version: "1", contentHash: `h-${id}`,
  payload: { kind: "LESSON", candidate: { scenes: scenes.map((s) => ({ id: s.id, purpose: s.purpose, content: { body: "b" },
    ...(s.blocks ? { teaching: { phase: "DEMONSTRATE", blocks: s.blocks } } : {}) })) } } }) as never;
const one = (b: unknown) => [lessonWith("lesson-1", [{ id: "sc0", purpose: "MODEL_WORKED_EXAMPLE", blocks: [b] }])];
// [id, expectation, problem, steps]. Expectation: "INCORRECT" (content is false), "NOT_INCORRECT" (content is correct).
const P: [string, string, string, Step[]][] = [
  ["F1 unsupported wording + false step", "INCORRECT", "Help Musu find how many mangoes: 24 and 13 more.", [{ text: "Add.", tex: "24+13=38" }]],
  ["F2 unparseable step + false step", "INCORRECT", "Calculate 24 + 13", [{ text: "Think.", tex: "x+2=5" }, { text: "Add.", tex: "24+13=38" }]],
  ["F3 false relation in prose only", "INCORRECT", "Calculate 24 + 13", [{ text: "24 + 13 = 38." }]],
  ["F4 false intermediate, correct final", "INCORRECT", "Calculate 6 x 7", [{ text: "s", tex: "6\\times7=40" }, { text: "s", tex: "6\\times7=42" }]],
  ["F5 wrong final answer in words", "INCORRECT", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is seven." }]],
  ["F6 wrong final answer as decimal", "INCORRECT", "Calculate 1/2 + 1/4", [{ text: "s", tex: "1/2+1/4=3/4" }, { text: "The answer is 0.8." }]],
  ["F7 compare: wrong conclusion in prose", "INCORRECT", "Compare 3/4 and 2/3.", [{ text: "s", tex: "3/4=9/12,\\quad2/3=8/12" }, { text: "s", tex: "9/12>8/12" }, { text: "So 2/3 is greater." }]],
  ["F8 subtract reversed direction", "INCORRECT", "Subtract 8 from 5", [{ text: "s", tex: "8-5=3" }]],
  ["F9 divide by zero", "INCORRECT", "Divide 12 by 0", [{ text: "s", tex: "12/0=0" }]],
  ["F10 float artefact", "INCORRECT", "Calculate 0.1 + 0.2", [{ text: "s", tex: "0.1+0.2=0.30000000000000004" }]],
  ["F11 ascending chain with an extra value", "NOT_VERIFIED", "Arrange 5, 3 and 9 in ascending order.", [{ text: "s", tex: "3<5<9<10" }]],
  ["F12 ascending order requested, descending given", "INCORRECT", "Arrange 5, 3 and 9 in ascending order.", [{ text: "s", tex: "9>5>3" }]],
  ["F13 wrong answer, then correct numeral elsewhere", "INCORRECT", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is 7, not 8." }]],
  ["F14 prose step false with 'is'", "INCORRECT", "Calculate 6 x 7", [{ text: "s", tex: "6\\times7=42" }, { text: "Check: 6 times 7 is 48." }]],
  ["F15 sign error", "INCORRECT", "Calculate 5 - 8", [{ text: "s", tex: "5-8=3" }]],
  ["C1 correct word problem (unsupported wording)", "NOT_INCORRECT", "Musu has 24 mangoes and gets 13 more. How many now?", [{ text: "s", tex: "24+13=37" }]],
  ["C2 correct answer in words", "NOT_INCORRECT", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is eight." }]],
  ["C3 correct equivalent fraction", "NOT_INCORRECT", "Calculate 1/2 + 1/4", [{ text: "s", tex: "1/2+1/4=3/4" }, { text: "The answer is 6/8." }]],
  ["C4 correct mixed number", "NOT_INCORRECT", "Calculate 1/2 + 1", [{ text: "s", tex: "1/2+1=3/2" }, { text: "The answer is 1 1/2." }]],
  ["C5 correct decimal equivalent", "NOT_INCORRECT", "Calculate 1/2 + 1/4", [{ text: "s", tex: "1/2+1/4=3/4" }, { text: "The answer is 0.75." }]],
  ["C6 intermediate numbers in final prose", "NOT_INCORRECT", "Calculate 24 x 13", [{ text: "s", tex: "24\\times10=240" }, { text: "s", tex: "24\\times3=72" }, { text: "s", tex: "240+72=312" }, { text: "First 240, then 72; the answer is 312." }]],
  ["C7 correct thousands-separated answer", "NOT_INCORRECT", "Calculate 999 + 6", [{ text: "s", tex: "999+6=1005" }, { text: "The answer is 1,005." }]],
  ["C8 correct ascending with equal values", "NOT_INCORRECT", "Arrange 1/2, 2/4 and 3/4 in ascending order.", [{ text: "s", tex: "1/2\\le2/4<3/4" }]],
  ["C9 correct with sqrt (unparseable)", "NOT_INCORRECT", "Calculate 3 + 4", [{ text: "s", tex: "\\sqrt{9}+4=7" }]],
  ["C10 correct answer with units", "NOT_INCORRECT", "Calculate 24 + 13", [{ text: "s", tex: "24+13=37" }, { text: "The answer is 37 mangoes." }]],
  ["C11 correct answer as 'one half'", "NOT_INCORRECT", "Calculate 1/4 + 1/4", [{ text: "s", tex: "1/4+1/4=1/2" }, { text: "The answer is one half." }]],
  ["C12 correct, answer restated with operands", "NOT_INCORRECT", "Calculate 24 + 13", [{ text: "s", tex: "24+13=37" }, { text: "24 and 13 make 37." }]],
  // Round 2 (71d88ebb): adversarial against the 1.3.1 final-prose binder
  ["A1 number word >99, false", "NOT_VERIFIED", "Calculate 60 + 61", [{ text: "s", tex: "60+61=121" }, { text: "The answer is one hundred twenty." }]],
  ["A2 number word >99, correct", "NOT_INCORRECT", "Calculate 60 + 61", [{ text: "s", tex: "60+61=121" }, { text: "The answer is one hundred twenty-one." }]],
  ["A3 hyphenated word, false", "INCORRECT", "Calculate 20 + 6", [{ text: "s", tex: "20+6=26" }, { text: "The answer is twenty-five." }]],
  ["A4 spaced compound word, false", "INCORRECT", "Calculate 70 + 7", [{ text: "s", tex: "70+7=77" }, { text: "The answer is seventy six." }]],
  ["A5 words and numerals mixed, false", "NOT_VERIFIED", "Calculate 999 + 6", [{ text: "s", tex: "999+6=1005" }, { text: "The answer is 1 thousand and 4." }]],
  ["A6 'seven, not eight' (false)", "INCORRECT", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is seven, not eight." }]],
  ["A7 '8, not 7' (correct)", "NOT_INCORRECT", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is 8, not 7." }]],
  ["A8 'The answer is not 8.' (false)", "NOT_VERIFIED", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is not 8." }]],
  ["A9 sign dropped in words (false)", "NOT_VERIFIED", "Calculate 5 - 8", [{ text: "s", tex: "5-8=-3" }, { text: "The answer is three." }]],
  ["A10 wrong mixed number", "INCORRECT", "Calculate 1/2 + 1", [{ text: "s", tex: "1/2+1=3/2" }, { text: "The answer is 1 1/4." }]],
  ["A11 'one and a half' correct", "NOT_INCORRECT", "Calculate 1/2 + 1", [{ text: "s", tex: "1/2+1=3/2" }, { text: "The answer is one and a half." }]],
  ["A12 wrong intermediate restated beside right result", "NOT_VERIFIED", "Calculate 24 x 13", [{ text: "s", tex: "24\\times10=240" }, { text: "s", tex: "24\\times3=72" }, { text: "s", tex: "240+72=312" }, { text: "First 250, then 72; the answer is 312." }]],
  ["A13 'eight' with false 'not' twist (false)", "NOT_VERIFIED", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is eight minus one." }]],
  ["N1 negation false: '3/4 is not greater than 2/3'", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is not greater than 2/3." }]],
  ["N2 negation true: '2/3 is not greater than 3/4'", "NOT_INCORRECT", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 2/3 is not greater than 3/4." }]],
  ["N3 \"isn't\" negation false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 isn't greater." }]],
  ["N4 'never greater' false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is never greater than 2/3." }]],
  ["T1 three-value greater claim, false tail", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3 and 1." }]],
  ["T2 chained greater, false link", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3, which is greater than 1." }]],
  ["T3 ordering prose claim, false", "NOT_VERIFIED", "Arrange 5, 3 and 9 in ascending order.", [{ text: "s", tex: "3<5<9" }, { text: "So 9 is less than 5 and 3." }]],
  ["H1 false comparison inside correct sentence", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "Since 1/2 is greater than 3/4, 3/4 is greater than 2/3." }]],
  ["H2 false 'because' clause", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "3/4 is greater than 2/3 because 9 is less than 8." }]],
  ["H3 false comparison in a non-final step", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Note that 8/12 is greater than 9/12." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["H4 'smaller' synonym false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is smaller than 2/3." }]],
  ["H5 equal claim false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 and 2/3 are equal." }]],
  ["H6 correct comparison, 'larger'", "NOT_INCORRECT", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is larger than 2/3." }]],
  ["H7 correct 'less than', reversed order", "NOT_INCORRECT", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 2/3 is less than 3/4." }]],
  // Round 3 (3b5bf262): residuals (a) non-final steps check only the "than" form, (b) number words in non-final steps unread,
  // (c) comparison words without a numeric claim are not claims; plus negation and symbol forms.
  ["R3a1 non-final 'exceeds' false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Note that 8/12 exceeds 9/12." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3a2 non-final 'is the greater' (no than) false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Of 8/12 and 9/12, 8/12 is the greater." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3a3 non-final equality claim false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Note that 8/12 and 9/12 are equal." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3a4 non-final 'greater than or equal to' false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Note that 8/12 is greater than or equal to 9/12." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3a5 non-final symbol in prose false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Note that 8/12 > 9/12." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3a6 non-final 'the greater number is' false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Of 9/12 and 8/12, the greater number is 8/12." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3a7 non-final 'fewer' false", "NOT_VERIFIED", "Calculate 24 + 13", [{ text: "Note 13 is more than 24." }, { text: "s", tex: "24+13=37" }]],
  ["R3a8 non-final 'bigger than' with 'is' omitted", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Here 8/12 bigger than 9/12." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3b1 non-final number words false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "Note that eight twelfths is greater than nine twelfths." }, { text: "s", tex: "9/12>8/12" }, { text: "So 3/4 is greater than 2/3." }]],
  ["R3b2 non-final small words false", "NOT_VERIFIED", "Calculate 5 + 3", [{ text: "Remember two is greater than three." }, { text: "s", tex: "5+3=8" }, { text: "The answer is 8." }]],
  ["R3b3 non-final false sum in words", "NOT_VERIFIED", "Calculate 5 + 3", [{ text: "Five and three make nine." }, { text: "s", tex: "5+3=8" }, { text: "The answer is 8." }]],
  ["R3b4 non-final false sum in numerals prose", "INCORRECT", "Calculate 5 + 3", [{ text: "Five plus three: 5 + 3 = 9." }, { text: "s", tex: "5+3=8" }, { text: "The answer is 8." }]],
  ["R3c1 final 'the larger fraction' (no than) false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 2/3 is the larger fraction." }]],
  ["R3c2 final 'the larger denominator' (not a claim) correct", "NOT_INCORRECT", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "Using the larger denominator 12, 3/4 is greater than 2/3." }]],
  ["R3c3 final 'wins' (unrecognised) false", "NOT_VERIFIED", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 2/3 wins." }]],
  ["R3n1 final 'No, 7.' after correct", "NOT_VERIFIED", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "Is it 8? No, it is 7." }]],
  ["R3n2 final 'Actually' correction false", "NOT_VERIFIED", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is 8. Actually it is 9." }]],
  ["R3n3 final 'hardly' negation false", "NOT_VERIFIED", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "The answer is hardly 8." }]],
  ["R3n4 correct with incidental 'no' word", "NOT_INCORRECT", "Calculate 24 + 13", [{ text: "s", tex: "24+13=37" }, { text: "There is no regrouping here; the answer is 37." }]],
  ["R3n5 correct 'isn't less'", "NOT_INCORRECT", "Compare 3/4 and 2/3.", [{ text: "s", tex: "9/12>8/12" }, { text: "So 3/4 isn't less than 2/3." }]],
  ["R3w1 'one-half' hyphenated correct", "NOT_INCORRECT", "Calculate 1/4 + 1/4", [{ text: "s", tex: "1/4+1/4=1/2" }, { text: "The answer is one-half." }]],
  ["R3w2 'a half' correct", "NOT_INCORRECT", "Calculate 1/4 + 1/4", [{ text: "s", tex: "1/4+1/4=1/2" }, { text: "The answer is a half." }]],
  ["R3w3 'three quarters' false", "NOT_VERIFIED", "Calculate 1/4 + 1/4", [{ text: "s", tex: "1/4+1/4=1/2" }, { text: "The answer is three quarters." }]],
  ["R3w4 'two hundred' false (scale word)", "NOT_VERIFIED", "Calculate 100 + 100", [{ text: "s", tex: "100+100=200" }, { text: "The answer is three hundred." }]],
  ["R3w5 'eight' correct after unread word elsewhere", "NOT_INCORRECT", "Calculate 5 + 3", [{ text: "s", tex: "5+3=8" }, { text: "Five and three make eight, a dozen minus four." }]],
];

P.push(
  ["Atlas squared suffix", "NOT_VERIFIED", "Add 24 and 13 squared.", [{ tex:"24+13=37", text:"The answer is 37." }]],
  ["Atlas cubed suffix", "NOT_VERIFIED", "Add 24 and 13 cubed.", [{ tex:"24+13=37", text:"The answer is 37." }]],
  ["Atlas squared quantity", "NOT_VERIFIED", "Find 3/4 of 12 squared.", [{ tex:"12/4=3;3*3=9", text:"The answer is 9." }]],
  ["Atlas wrong earlier answer", "NOT_VERIFIED", "Calculate 24 + 13.", [{tex:"24+13=37",text:"The answer is 24."},{tex:"37=37",text:"This completes the calculation."}]],
  ["Atlas signed", "VERIFIED", "Calculate 5 - 8", [{text:"Subtract.",tex:"5-8=-3"},{text:"The answer is -3."}]],
  ["Atlas ascending", "VERIFIED", "Arrange 5, 3 and 9 in ascending order.", [{text:"Arrange.",tex:"3<5<9"}]],
);

const outcomes = {
  VERIFIED: "VERIFIED_CORRECT",
  INCORRECT: "VERIFIED_INCORRECT",
  UNVERIFIED: "UNSUPPORTED_OR_UNVERIFIED",
};

it("keeps all 25 round-three cases", () => {
  expect(new Set(P.filter(([id]) => id.startsWith("R3")).map(([id]) => id)).size).toBe(25);
});

it.each(P)("%s", (id, expected, problem, steps) => {
  const artifacts = one(block("w", problem, steps));
  const [result] = workedExampleVerdicts({ artifacts });
  const gate = checkWorkedExamples({ artifacts, authorProviders: ["openai"] as never });
  if (expected === "NOT_VERIFIED") expect(result.verdict).not.toBe("VERIFIED");
  else if (expected === "NOT_INCORRECT") expect(result.verdict).not.toBe("INCORRECT");
  else expect(result.verdict).toBe(expected);
  if (id.startsWith("C4 ")) expect(result.verdict).toBe("VERIFIED");
  expect(gate.status).toBe(result.verdict === "VERIFIED" ? "PASS" : "FAIL");
  expect(result).toHaveProperty("outcome", outcomes[result.verdict]);
});