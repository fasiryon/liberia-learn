/**
 * Atlas F1 (ATLAS-F1-ADVERSARIAL-REVIEW-20261120): the learner projection itself must be keyless, feedback is released
 * one answered item at a time, and the candidate checker scans formative option feedback. Always-on assertions use a
 * committed native lesson with sentinels planted in every option's feedback; the exact Atlas overlay assertions also run
 * on the pinned canonical AU-3 r3 bytes where that folder is supplied (G4_FRACTIONS_R2_DIR, as the other r3 suites).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findAnswerLeaks } from "@/lib/content-factory/v2/answerSeparation";
import { ageBandForGrade } from "@/lib/curriculum/v2/authoringContext";
import { formativeFeedbackFor, toLessonExperience, toReviewerLessonExperience } from "@/lib/curriculum/v2/compat";
import type { CandidateLessonV2, CurriculumLessonV2 } from "@/lib/curriculum/v2/contract";
import { runG4Proof } from "@/lib/curriculum/v2/g4Proof";
import { parseCandidateLessonV2 } from "@/lib/curriculum/v2/parse";

const SENTINEL = "SENTINEL-F1-option-feedback-must-not-leak";
const FRACTIONS = "moe-math-g4-s1-p3-number-theory-and-fraction-obj5";
function planted(): CurriculumLessonV2 & Record<string, any> {
  const outcome = runG4Proof("equivalent-fractions.json", FRACTIONS);
  if (outcome.status === "REJECTED") throw new Error(outcome.errors.join());
  const lesson = JSON.parse(JSON.stringify(outcome.lesson));
  for (const scene of lesson.scenes) if (scene.interaction.kind === "SINGLE_CHOICE") for (const item of scene.interaction.items) for (const option of item.options) option.feedback = `${SENTINEL} ${item.id} ${option.id}`;
  return lesson;
}
const formativeItems = (lesson: CurriculumLessonV2): any[] => lesson.scenes.flatMap((s: any) => s.interaction.kind === "SINGLE_CHOICE" ? s.interaction.items : []);

/** Strict structural oracle (the Atlas overlay's): any protected field name at any depth, numeric or short values included. */
const PROTECTED = new Set(["correctIndex", "correctOptionId", "correctOptionIds", "expectedOptionId", "formativeKey", "optionFeedback", "feedback", "modelAnswer", "scoringSpec"]);
function violations(value: unknown, at = "$"): string[] {
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([k, v]) => [...(PROTECTED.has(k) ? [`${at}.${k}`] : []), ...violations(v, `${at}.${k}`)]);
}

describe("F1: compat.toLessonExperience (the learner projection) is keyless", () => {
  it("is not vacuous: the committed lesson has several formative items", () => expect(formativeItems(planted()).length).toBeGreaterThan(1));
  it("every formative item is id/prompt/options only, SERVER_REQUIRED, with no protected field at any depth and no sentinel", () => {
    const learner = toLessonExperience(planted());
    const mc = learner.scenes.filter((s) => s.interaction.kind === "MULTIPLE_CHOICE");
    expect(mc.length).toBeGreaterThan(0);
    for (const scene of mc) {
      expect((scene.interaction as any).feedbackAuthority).toBe("SERVER_REQUIRED");
      for (const item of (scene.interaction as any).items) { expect(Object.keys(item).sort()).toEqual(["id", "options", "prompt"]); expect(violations(item)).toEqual([]); }
    }
    expect(JSON.stringify(learner)).not.toContain(SENTINEL);
  });
  it("control: the explicit reviewer-only projection still carries keys (so the oracle above is not blind)", () => {
    const reviewer = toReviewerLessonExperience(planted());
    expect(JSON.stringify(reviewer)).toContain(SENTINEL);
    expect(violations(reviewer.scenes).length).toBeGreaterThan(0);
  });
});

describe("F1: post-response feedback is released one answered item at a time", () => {
  it("returns only the chosen option's feedback on the answered item; nothing of any other option or item", () => {
    const lesson = planted();
    const [first, ...others] = formativeItems(lesson);
    const chosen = first.options[0];
    const release = formativeFeedbackFor(lesson.scenes, { itemId: first.id, selectedOptionId: chosen.id });
    expect(Object.keys(release).sort()).toEqual(["feedback", "itemId", "matchesKey", "optionId"]);
    expect(release).toEqual({ itemId: first.id, optionId: chosen.id, matchesKey: chosen.id === first.formativeKey.expectedOptionId, feedback: chosen.feedback });
    const text = JSON.stringify(release);
    for (const other of first.options.filter((o: any) => o.id !== chosen.id)) expect(text).not.toContain(other.feedback);
    for (const item of others) { expect(text).not.toContain(item.id); for (const o of item.options) expect(text).not.toContain(o.feedback); }
  });
  it("fails closed on an unknown item or option", () => {
    const lesson = planted();
    const item = formativeItems(lesson)[0];
    expect(() => formativeFeedbackFor(lesson.scenes, { itemId: "no-such-item", selectedOptionId: item.options[0].id })).toThrow("formative_item_unknown");
    expect(() => formativeFeedbackFor(lesson.scenes, { itemId: item.id, selectedOptionId: "no-such-option" })).toThrow("formative_option_unknown");
  });
});

describe("F1: the candidate checker scans formative option feedback", () => {
  const marker = "atlas protected feedback sentinel requires isolation";
  const asCandidate = (lesson: CurriculumLessonV2) => ({ scenes: lesson.scenes }) as unknown as CandidateLessonV2;
  it("catches another item's answer planted in a practice option's feedback", () => {
    const lesson = planted();
    formativeItems(lesson)[0].options[0].feedback = marker;
    expect(findAnswerLeaks(asCandidate(lesson), [{ itemId: "probe", statements: [marker] }]).length).toBeGreaterThan(0);
  });
  it("does not flag feedback that explains its OWN item's answer (released only after that item is answered)", () => {
    const lesson = planted();
    const item = formativeItems(lesson)[0];
    item.options[0].feedback = marker;
    expect(findAnswerLeaks(asCandidate(lesson), [{ itemId: item.id, statements: [marker] }])).toEqual([]);
  });
});

const R3_DIR = process.env.G4_FRACTIONS_R2_DIR;
describe.skipIf(!R3_DIR)("F1: the Atlas overlay assertions on canonical AU-3 r3 (sha256 832f256d...)", () => {
  const practices = () => {
    const bytes = readFileSync(path.join(R3_DIR!, "fixture/lesson-candidate.json"), "utf8");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("832f256de70005cd73f1fc58f7f2e4ee9c785596fb8c63d4158e3b88be55ff8c");
    const c = parseCandidateLessonV2(JSON.stringify(JSON.parse(bytes).candidate));
    return toLessonExperience({
      identity: { lessonId: "f1", version: "0.0.0", title: c.title, grade: 4, subject: "MATH", unitId: "f1" }, ageBand: ageBandForGrade(4), scenes: c.scenes, labLinks: [],
      assessmentHandoffs: c.assessmentRequests.map((r) => ({ requestId: r.id, player: "ASSESSMENT_PLAYER_V2", scoring: "SERVER_AUTHORITY", objectiveIds: r.objectiveIds, interaction: r.interaction, evidenceType: r.evidenceType, difficulty: r.difficulty, misconceptionIds: r.misconceptionIds, tools: { allowed: r.tools.requested, prohibited: r.tools.prohibited }, offline: r.offline, governedItems: [] })),
      objectives: [], authoring: { releaseId: null, releaseIdentity: null },
    } as never).scenes.flatMap((s: any) => s.interaction.kind === "MULTIPLE_CHOICE" ? s.interaction.items : []);
  };
  it("exactly six real practice items (not vacuous)", () => expect(practices()).toHaveLength(6));
  for (let i = 0; i < 6; i++) it(`practice item ${i + 1}: no correctness index or protected feedback before a response`, () => expect(violations(practices()[i])).toEqual([]));
  it("the five other unanswered items carry nothing protected", () => expect(practices().slice(1).flatMap((x: any) => violations(x))).toEqual([]));
});
