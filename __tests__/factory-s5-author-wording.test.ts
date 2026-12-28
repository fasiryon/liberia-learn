/**
 * S5 author wording (CoS 12-13 pre-provider check; T1). curriculum.v2.lesson 1.2.0 = 1.1.0 + one section naming the
 * worked-solution forms the factory checker can verify. Proves: (1) the archive is locked and bound; (2) 1.2.0 differs from
 * 1.1.0 ONLY by that section; (3) the V4 pipeline uses 1.2.0; (4) keyless probe: every form the note names VERIFIES on the
 * actual checker, and the wordings it warns against do not (so the note is needed). No gate or checker change.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getPrompt } from "@/lib/ai/promptRegistry";
import { WORKED_EXAMPLE_CHECKER, workedExampleVerdicts } from "@/lib/content-factory/v2/workedExampleChecker";
import { CURRICULUM_V4_SYSTEM_TEMPLATE, CURRICULUM_V4_USER_TEMPLATE } from "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.1.0";
import { CURRICULUM_V4_2_SYSTEM_TEMPLATE, CURRICULUM_V4_2_USER_TEMPLATE, curriculumV4_2LessonArchive, curriculumV4_2PromptHash } from "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.2.0";
type Step = { text: string; tex?: string };
const block = (id: string, problem: string, steps: Step[]) => ({ type: "WORKED_SOLUTION", id, problem, steps });
const lessonWith = (id: string, scenes: { id: string; purpose: string; blocks?: unknown[] }[]) => ({ id, version: "1", contentHash: `h-${id}`,
  payload: { kind: "LESSON", candidate: { scenes: scenes.map((s) => ({ id: s.id, purpose: s.purpose, content: { body: "b" },
    ...(s.blocks ? { teaching: { phase: "DEMONSTRATE", blocks: s.blocks } } : {}) })) } } }) as never;
const one = (b: unknown) => [lessonWith("lesson-1", [{ id: "sc0", purpose: "MODEL_WORKED_EXAMPLE", blocks: [b] }])];
// [id, expectation, problem, steps]. Expectation: "INCORRECT" (content is false), "NOT_INCORRECT" (content is correct).

const lock = JSON.parse(readFileSync("lib/ai/prompts/prompt-manifest.lock.json", "utf8")).entries.find((e: any) => e.key === "curriculum.v2.lesson" && e.version === "1.2.0");

describe("curriculum.v2.lesson 1.2.0 archive", () => {
  it("is locked: file and prompt-pair hashes match the manifest; both halves are registered at 1.2.0", () => {
    expect(createHash("sha256").update(readFileSync(lock.path)).digest("hex")).toBe(lock.fileSha256);
    expect(curriculumV4_2PromptHash).toBe(lock.promptSha256);
    expect(getPrompt(curriculumV4_2LessonArchive.systemKey, "1.2.0").template).toBe(CURRICULUM_V4_2_SYSTEM_TEMPLATE);
    expect(getPrompt(curriculumV4_2LessonArchive.systemKey, "1.1.0").template).toBe(CURRICULUM_V4_SYSTEM_TEMPLATE);
  });
  it("differs from 1.1.0 only by the inserted worked-solution section (user template identical)", () => {
    expect(CURRICULUM_V4_2_USER_TEMPLATE).toBe(CURRICULUM_V4_USER_TEMPLATE);
    const a = CURRICULUM_V4_SYSTEM_TEMPLATE.split("\n"), b = CURRICULUM_V4_2_SYSTEM_TEMPLATE.split("\n");
    const start = b.findIndex((l) => l.startsWith("Worked solutions are machine-checked"));
    const added = b.slice(start, start + (b.length - a.length));
    expect([...b.slice(0, start), ...b.slice(start + added.length)]).toEqual(a);
    expect(added).toHaveLength(10); // nine lines and the blank line that separates the section
    expect(added.join("\n")).not.toMatch(/approv|release|publish|mastery|answer key|rubric/i);
  });
  it("the V4 lesson pipeline is bound to 1.2.0", () => {
    const src = readFileSync("lib/curriculum/v2/pipeline.ts", "utf8");
    expect(src).toMatch(/curriculumV4_2PromptHash as curriculumV4PromptHash\b.*curriculum\.v2\.lesson\/1\.2\.0/);
  });
});

describe("keyless probe on the actual checker (" + WORKED_EXAMPLE_CHECKER.version + ")", () => {
  const verdict = (problem: string, steps: Step[]) => workedExampleVerdicts({ artifacts: one(block("w", problem, steps)) as never })[0].verdict;
  const ans = (n: string): Step => ({ text: `The answer is ${n}.` });
  // Every problem form the note names, written as the note instructs (numbers only in tex; one action word; answer step).
  const NOTE_FORMS: [string, Step[]][] = [
    ["Calculate 3/4 × 12.", [{ text: "Multiply", tex: "3/4 \\times 12 = 9" }, ans("9")]],
    ["Find 3/4 × 12.", [{ text: "Multiply", tex: "3/4 \\times 12 = 9" }, ans("9")]],
    ["Evaluate 15 - 6.", [{ text: "Subtract", tex: "15 - 6 = 9" }, ans("9")]],
    ["Work out 7 + 8.", [{ text: "Add", tex: "7 + 8 = 15" }, ans("15")]],
    ["What is 12 ÷ 4?", [{ text: "Divide", tex: "12 \\div 4 = 3" }, ans("3")]],
    ["Find 3/4 of 8 counters.", [{ text: "Divide", tex: "8 \\div 4 = 2" }, { text: "Multiply", tex: "3 \\times 2 = 6" }, ans("6")]],
    ["Find 2/3 of 9 kola nuts.", [{ text: "Divide", tex: "9 \\div 3 = 3" }, { text: "Multiply", tex: "2 \\times 3 = 6" }, ans("6")]],
    ["Add 1/4 and 2/4.", [{ text: "Combine", tex: "1/4 + 2/4 = 3/4" }, ans("3/4")]],
    ["Subtract 2 from 9.", [{ text: "Subtract", tex: "9 - 2 = 7" }, ans("7")]],
    ["Multiply 6 by 4.", [{ text: "Multiply", tex: "6 \\times 4 = 24" }, ans("24")]],
    ["Divide 20 by 5.", [{ text: "Divide", tex: "20 \\div 5 = 4" }, ans("4")]],
    ["Compare 2/3 and 3/4.", [{ text: "Compare", tex: "2/3 < 3/4" }]],
    ["Order 1/2, 2/3 and 3/4 from least to greatest.", [{ text: "Arrange", tex: "1/2 < 2/3 < 3/4" }]],
    ["Order 1/2, 2/3 and 3/4 from greatest to least.", [{ text: "Arrange", tex: "3/4 > 2/3 > 1/2" }]],
  ];
  it.each(NOTE_FORMS)("note form VERIFIES: %s", (problem, steps) => expect(verdict(problem, steps)).toBe("VERIFIED"));
  // The phrasings the note steers away from: refused today (fail-closed), never VERIFIED. This is why the note exists.
  const AVOIDED: [string, string, Step[]][] = [
    ["story in problem", "Musu has 8 kola nuts and gives away 3/4 of them. How many does she give away?", [{ text: "Divide", tex: "8 \\div 4 = 2" }, ans("6")]],
    ["numbers in step prose", "Find 3/4 of 8 counters.", [{ text: "Divide into 4 equal groups.", tex: "8 \\div 4 = 2" }, { text: "Take 3 groups.", tex: "3 \\times 2 = 6" }, ans("6")]],
    ["step word outside the list", "Order 1/2, 2/3 and 3/4 from least to greatest.", [{ text: "Order", tex: "1/2 < 2/3 < 3/4" }]],
  ];
  it.each(AVOIDED)("avoided wording is not VERIFIED: %s", (_n, problem, steps) => expect(verdict(problem, steps)).not.toBe("VERIFIED"));
  it("a correct-but-wrong-answer example under a note form is still INCORRECT (the note changes no gate)", () => {
    expect(verdict("Find 3/4 of 8 counters.", [{ text: "Divide", tex: "8 \\div 4 = 2" }, { text: "Multiply", tex: "3 \\times 2 = 6" }, ans("5")])).toBe("INCORRECT");
  });
});
