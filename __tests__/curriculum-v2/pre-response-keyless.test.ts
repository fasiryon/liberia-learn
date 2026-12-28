/**
 * Atlas F1 (ATLAS-FACTORY-EBB0FC6F-TECHNICAL-VERDICT-20261120): a learner payload sent, cached or hydrated BEFORE a
 * response must carry no formative correctness. compat.toLessonExperience (the reviewer/authoring projection) derives
 * `correctIndex` and per-option feedback; the student projection and the runtime now strip them (stripFormativeKeys),
 * and the checker scans exactly those fields, with Atlas's sentinel method: a planted option-feedback string must never
 * reach a learner payload under any field name.
 */
import { describe, expect, it } from "vitest";
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { toLessonExperience, toReviewerLessonExperience } from "@/lib/curriculum/v2/compat";
import { runG4Proof } from "@/lib/curriculum/v2/g4Proof";
import { findPreResponseLeaks } from "@/lib/content-factory/v2/answerSeparation";
import { formativeKeyPaths, stripFormativeKeys } from "@/lib/learner-experience/keylessFormative";
import type { CandidateInteraction, CandidateLessonV2, CurriculumLessonV2 } from "@/lib/curriculum/v2/contract";

const SENTINEL = "SENTINEL-F1-option-feedback-must-not-leak";
const FRACTIONS = "moe-math-g4-s1-p3-number-theory-and-fraction-obj5";
/** A real committed native lesson with formative multiple-choice items, with the sentinel planted in EVERY option's feedback. */
function planted(): CurriculumLessonV2 & Record<string, any> {
  const outcome = runG4Proof("equivalent-fractions.json", FRACTIONS);
  if (outcome.status === "REJECTED") throw new Error(outcome.errors.join());
  const lesson = JSON.parse(JSON.stringify(outcome.lesson));
  let planted = 0;
  for (const scene of lesson.scenes) if (scene.interaction.kind === "SINGLE_CHOICE") for (const item of scene.interaction.items) for (const option of item.options) { option.feedback = `${SENTINEL} ${option.id}`; planted++; }
  if (planted === 0) throw new Error("fixture has no formative options: the test would be vacuous");
  return lesson;
}
const asCandidate = (lesson: CurriculumLessonV2) => ({ scenes: lesson.scenes }) as unknown as CandidateLessonV2;

describe("Atlas F1: pre-response learner payloads are keyless", () => {
  it("control: only the explicit REVIEWER projection carries correctIndex and the planted feedback, and the checker sees it", () => {
    const lesson = planted();
    const keyed = toReviewerLessonExperience(lesson);
    expect(JSON.stringify(keyed)).toContain(SENTINEL);
    expect(JSON.stringify(keyed)).toMatch(/"correctIndex"/);
    const leaks = findPreResponseLeaks(keyed, asCandidate(lesson));
    expect(leaks.some((l) => /correctIndex/.test(l.field))).toBe(true);
    expect(leaks.some((l) => l.field.endsWith(".feedback") && l.itemId !== "(key field)")).toBe(true);
  });
  it("the student projection sent over the network and cached offline carries neither the sentinel nor any key field", () => {
    const lesson = planted();
    const payload = projectStudentLessonPayload({ title: "Fractions", curriculumV2: lesson });
    expect(payload.studentReady).not.toBe(false);
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain(SENTINEL);
    expect(formativeKeyPaths(payload)).toEqual([]);
    expect(findPreResponseLeaks(payload, asCandidate(lesson))).toEqual([]);
    const mc = (payload.lessonExperience as any).scenes.filter((s: any) => s.interaction.kind === "MULTIPLE_CHOICE");
    expect(mc.length).toBeGreaterThan(0);
    for (const s of mc) { expect(s.interaction.feedbackAuthority).toBe("SERVER_REQUIRED"); for (const item of s.interaction.items) expect(Object.keys(item).sort()).toEqual(["id", "options", "prompt"]); }
  });
  it("stripFormativeKeys keeps prompts and options, removes every correctness field, and is idempotent", () => {
    const keyed = toReviewerLessonExperience(planted());
    const once = stripFormativeKeys(keyed), twice = stripFormativeKeys(once);
    expect(twice).toEqual(once);
    expect(formativeKeyPaths(once)).toEqual([]);
    expect(JSON.stringify(once)).not.toContain(SENTINEL);
    const before = keyed.scenes.filter((s) => s.interaction.kind === "MULTIPLE_CHOICE").flatMap((s) => (s.interaction as any).items.map((i: any) => [i.id, i.prompt, i.options]));
    const after = once.scenes.filter((s) => s.interaction.kind === "MULTIPLE_CHOICE").flatMap((s) => (s.interaction as any).items.map((i: any) => [i.id, i.prompt, i.options]));
    expect(after).toEqual(before);
  });
  it("the checker reports a sentinel smuggled under an innocuous field name", () => {
    const lesson = planted();
    const payload = projectStudentLessonPayload({ title: "Fractions", curriculumV2: lesson }) as any;
    const choice = lesson.scenes.map((scene) => scene.interaction).find((i): i is Extract<CandidateInteraction, { kind: "SINGLE_CHOICE" }> => i.kind === "SINGLE_CHOICE");
    if (!choice) throw new Error("fixture_single_choice_missing");
    const first = choice.items[0].options[0];
    payload.lessonExperience.scenes[0].note = first.feedback;
    expect(findPreResponseLeaks(payload, asCandidate(lesson)).length).toBeGreaterThan(0);
  });
});
