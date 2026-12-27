/**
 * Keyless formative projection (Atlas F1, 2026-11-20; AU-3 r3 verdict NT-10/NT-14/NT-17): a learner payload that is sent,
 * cached or hydrated BEFORE the learner answers carries no correctness: no `correctIndex`, no per-option or correct/incorrect
 * feedback, no formative key. Multiple-choice checks become `feedbackAuthority: "SERVER_REQUIRED"` items (id, prompt,
 * options only), which the player already renders as "Your choice is saved" (components/learner-experience/SceneViews.tsx).
 *
 * One implementation, used by the server projection (lib/curriculum/studentLessonProjection.ts) and by the client runtime
 * (lib/learner-experience/lessonRuntime.ts), so the network payload, the offline cache and the rendered page agree.
 */
import type { LessonExperience } from "./types";

export function stripFormativeKeys(experience: LessonExperience): LessonExperience {
  return { ...experience, scenes: experience.scenes.map((scene) => scene.interaction.kind === "MULTIPLE_CHOICE"
    ? { ...scene, interaction: { kind: "MULTIPLE_CHOICE", feedbackAuthority: "SERVER_REQUIRED", items: scene.interaction.items.map(({ id, prompt, options }) => ({ id, prompt, options })) } }
    : scene) } as LessonExperience;
}

/** Field names that would carry correctness or feedback (`feedbackAuthority` is the keyless marker itself). */
const KEY_FIELD = /correct|answerkey|scoringkey|feedback|grading|solution|formativekey|expectedoption/i;

/** Every path in a learner payload whose field name carries correctness or feedback. Empty means keyless. */
export function formativeKeyPaths(value: unknown, at = "$"): string[] {
  if (Array.isArray(value)) return value.flatMap((child, i) => formativeKeyPaths(child, `${at}[${i}]`));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => [
    ...(key !== "feedbackAuthority" && KEY_FIELD.test(key) ? [`${at}.${key}`] : []),
    ...formativeKeyPaths(child, `${at}.${key}`),
  ]);
}
