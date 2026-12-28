/**
 * Q4 (a1) slice 1, items 4-5 (learner side; CoS 12-03): the Assessment Player V2 handoff accepts END_OF_LESSON constructed-
 * response items alongside multiple choice. The ref carries prompt + limits only (no key, rubric or guide by construction).
 * Completion: required text must be non-blank and within maxChars; an optional (extension) item may stay blank.
 * The evidence envelope sends text as a response only; it is never an answer index (no mastery claim; moderation is slice 3).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { hydropowerLessonExperience as base } from "@/lib/learner-experience/fixtures/hydropowerLesson";
import { initialProgress, isSceneComplete, recordResponse } from "@/lib/learner-experience/progress";
import { buildEvidenceEnvelope } from "@/lib/learner-experience/evidenceHandoff";
import { resolveLessonDelivery } from "@/lib/learner-experience/lessonRuntime";
import { runtimeLessonDelivery } from "../../e2e/product-design-v2/lessonFixtures";
import { assertNoLearnerSecretKeys } from "@/lib/learner-experience/learnerSafeExperience";
import { AssessmentHandoffSeam } from "@/components/learner-experience/SceneViews";
import type { AssessmentItemRef, LessonExperience, Scene } from "@/lib/learner-experience/types";

const handoffIndex = base.scenes.findIndex((s) => s.interaction.kind === "ASSESSMENT_HANDOFF");
const original = base.scenes[handoffIndex];
const choice = (original.interaction as Extract<Scene["interaction"], { kind: "ASSESSMENT_HANDOFF" }>).assessment.items[0];
const transfer: AssessmentItemRef = { itemId: "eol-transfer", itemVersion: "1.0.0", prompt: "Explain how a fishing catch shared by 4 families shows one quarter.", responseKind: "TEXT", maxChars: 400, optional: false, phase: "END_OF_LESSON" };
const extension: AssessmentItemRef = { itemId: "eol-extension", itemVersion: "1.0.0", prompt: "Optional challenge: find the whole when one third is 6 fish.", responseKind: "TEXT", maxChars: 400, optional: true, phase: "END_OF_LESSON" };
const scene: Scene = { ...original, interaction: { kind: "ASSESSMENT_HANDOFF", assessment: { ...(original.interaction as Extract<Scene["interaction"], { kind: "ASSESSMENT_HANDOFF" }>).assessment, items: [choice, transfer, extension] } } };
const experience: LessonExperience = { ...base, scenes: base.scenes.map((s, i) => (i === handoffIndex ? scene : s)) };

describe("completion", () => {
  const start = initialProgress(experience, "2026-12-03T00:00:00.000Z");
  it("needs the choice answered AND the required text written; the optional extension may stay blank", () => {
    let p = recordResponse(start, scene.id, choice.itemId, 1);
    expect(isSceneComplete(scene, p)).toBe(false);
    p = recordResponse(p, scene.id, transfer.itemId, "   ");
    expect(isSceneComplete(scene, p)).toBe(false);
    p = recordResponse(p, scene.id, transfer.itemId, "Each family gets 1 of 4 equal shares.");
    expect(isSceneComplete(scene, p)).toBe(true);
  });
  it("a text answer longer than maxChars does not complete the scene", () => {
    const p = recordResponse(recordResponse(start, scene.id, choice.itemId, 1), scene.id, transfer.itemId, "x".repeat(401));
    expect(isSceneComplete(scene, p)).toBe(false);
  });
  it("a number recorded against a text item does not count, and text against a choice item does not count", () => {
    const p = recordResponse(recordResponse(start, scene.id, choice.itemId, "1"), scene.id, transfer.itemId, 3);
    expect(isSceneComplete(scene, p)).toBe(false);
  });
});

describe("evidence envelope", () => {
  it("text goes as a response, never as an answer index; choice items are unchanged", () => {
    let p = initialProgress(experience, "2026-12-03T00:00:00.000Z");
    p = recordResponse(recordResponse(p, scene.id, choice.itemId, 2), scene.id, transfer.itemId, "Each family gets one share.");
    const envelope = buildEvidenceEnvelope(experience, p, [], {});
    const obs = envelope.observations.find((o) => o.sceneId === scene.id);
    const responses = (obs?.payload as { responses: Record<string, unknown>[] }).responses;
    expect(responses.find((r) => r.itemId === choice.itemId)).toEqual({ itemId: choice.itemId, itemVersion: choice.itemVersion, selectedAnswerIndex: 2 });
    expect(responses.find((r) => r.itemId === transfer.itemId)).toEqual({ itemId: transfer.itemId, itemVersion: "1.0.0", responseKind: "TEXT", text: "Each family gets one share." });
    expect(responses.find((r) => r.itemId === extension.itemId)).toEqual({ itemId: extension.itemId, itemVersion: "1.0.0", responseKind: "TEXT", text: null });
  });
});

describe("the lesson as the pupil's device receives it", () => {
  const receive = (item: object) => {
    const delivery = structuredClone(runtimeLessonDelivery(6)) as unknown as { scenes: { id: string; interaction: { assessment: { items: object[] } } }[] };
    delivery.scenes.find((s) => s.id === "final")!.interaction.assessment.items.push(item);
    return resolveLessonDelivery(delivery as never, { serverCompletedAt: null });
  };
  it("keeps a written item, its limits and nothing else", () => {
    const lesson = receive({ ...transfer, unknownField: "dropped" });
    if (lesson.kind !== "NATIVE") throw new Error(JSON.stringify(lesson));
    const final = lesson.experience.scenes.find((s) => s.id === "final")!.interaction as Extract<Scene["interaction"], { kind: "ASSESSMENT_HANDOFF" }>;
    expect(final.assessment.items.at(-1)).toEqual(transfer); expect(final.assessment.items[0]).toHaveProperty("options");
  });
  it.each([["kind", { responseKind: "DRAWING" }], ["limit", { maxChars: 0 }], ["limit type", { maxChars: 1.5 }], ["phase", { phase: "PRACTICE" }], ["optional", { optional: "yes" }]])("refuses a written item with a wrong %s", (_label, change) => {
    expect(receive({ ...transfer, ...change })).toMatchObject({ kind: "UNAVAILABLE", reason: "NOT_STUDENT_READY" });
  });
});

describe("renderer", () => {
  const render = () => renderToStaticMarkup(<AssessmentHandoffSeam scene={scene} progress={initialProgress(experience)} onAnswer={() => {}} submitted={false} />);
  it("renders a labelled textarea with maxlength for each text item and keeps the radios for choice items", () => {
    const html = render();
    expect(html).toContain('type="radio"');
    expect((html.match(/<textarea/g) ?? []).length).toBe(2);
    expect(html).toMatch(/<textarea[^>]*maxLength="400"|<textarea[^>]*maxlength="400"/);
    expect(html).toContain(transfer.prompt);
  });
  it("leaves who marks the answer to the lesson's own note, because not every lesson sends answers", () => {
    expect(render()).toContain("400 characters.");
    expect(render()).not.toMatch(/teacher will/i);
  });
  it("marks the extension as optional", () => {
    expect(render()).toMatch(/Optional/);
  });
  it("the learner projection of the scene carries no key, rubric or guide", () => {
    expect(() => assertNoLearnerSecretKeys(scene)).not.toThrow();
    expect(JSON.stringify(scene)).not.toMatch(/rubric|scoringGuide|correctIndex|acceptedAnswers/i);
  });
});
