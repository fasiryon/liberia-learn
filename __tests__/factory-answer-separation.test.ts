/** ILC standard A + AU-3R1 item 2: keyed answer statements never appear in learner-facing lesson fields. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { answerStatements, findAnswerLeaks } from "@/lib/content-factory/v2/answerSeparation";
import type { CandidateLessonV2 } from "@/lib/curriculum/v2/contract";

const CANDIDATE = "curriculum/factory-v4/drafts/4.0.0-schoolday-primary-math.2-draft.1/g4-math-three-digit-products/candidate.json";
const lesson = () => JSON.parse(readFileSync(CANDIDATE, "utf8")) as CandidateLessonV2;
const item = { key: { kind: "SINGLE_SELECT", correctOptionId: "o3" }, options: [{ optionId: "o1", text: "Nine boxes of chalk" }, { optionId: "o3", text: "Musu packs 642 reading cards in total" }],
  explanation: "200 × 3 = 600. Add the parts: 600 + 30 + 12 = 642 cards altogether.", modelAnswer: "Musu is right because the zero holds the tens place in 306." };
const answers = [{ itemId: "fixture-item-1", statements: answerStatements(item) }];

describe("teacher-only answer separation", () => {
  it("extracts statements (correct option, model answer, explanation sentences), never bare numbers or short tokens", () => {
    expect(answers[0].statements).toContain("musu packs 642 reading cards in total");
    expect(answers[0].statements).not.toContain("nine boxes of chalk");
    expect(answerStatements({ key: { kind: "NUMERIC" }, explanation: "Yes. 9." })).toEqual([]);
  });
  it("passes a lesson that does not contain the keyed statements", () => {
    expect(findAnswerLeaks(lesson(), answers)).toEqual([]);
  });
  it.each(["offline.note", "hints", "accessibility.textAlternative", "feedback", "content.body"])("flags a keyed answer copied into %s", (field) => {
    const c = structuredClone(lesson()) as any;
    const s = c.scenes[c.scenes.length - 1];
    const leak = "Musu is right because the zero holds the tens place in 306.";
    if (field === "offline.note") s.offline.note += ` ${leak}`;
    if (field === "hints") s.hints = [...s.hints, leak];
    if (field === "accessibility.textAlternative") s.accessibility.textAlternative += ` ${leak}`;
    if (field === "feedback") s.feedback = { onSuccess: leak, onStruggle: "Try again." };
    if (field === "content.body") s.content.body += ` ${leak.toUpperCase()}`;
    expect(findAnswerLeaks(c, answers)).toEqual([expect.objectContaining({ itemId: "fixture-item-1", sceneId: s.id })]);
  });
  it("does not flag the teacher-only expectedObservation field", () => {
    const c = structuredClone(lesson()) as any;
    c.scenes[0].expectedObservation = "Musu is right because the zero holds the tens place in 306.";
    expect(findAnswerLeaks(c, answers)).toEqual([]);
  });
});

describe("answer markers in independent scenes", () => {
  it("flags a teacher key written into an independent scene's offline note (the AU-3R1 finding), and ignores guided scenes", async () => {
    const { findAnswerMarkerLeaks } = await import("@/lib/content-factory/v2/answerSeparation");
    expect(findAnswerMarkerLeaks(lesson())).toEqual([]);
    const c = structuredClone(lesson()) as any;
    const guided = c.scenes.find((s: any) => s.purpose === "GUIDED_PRACTICE" || s.purpose === "MODEL_WORKED_EXAMPLE");
    guided.offline.note += " Answers: shown on the board.";
    expect(findAnswerMarkerLeaks(c)).toEqual([]);
    const independent = c.scenes.find((s: any) => ["INDEPENDENT_PRACTICE", "APPLY"].includes(s.purpose)) ?? c.scenes[c.scenes.length - 1];
    independent.purpose = "INDEPENDENT_PRACTICE";
    independent.offline.note += " Key: No. 2 equal groups of 5; 1 group is 5.";
    expect(findAnswerMarkerLeaks(c)).toEqual([expect.objectContaining({ sceneId: independent.id, field: "offline.note" })]);
  });
});
