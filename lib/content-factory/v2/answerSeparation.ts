/**
 * Teacher-only answer separation (owner 2026-11-19 ILC standard A; AU-3R1 review item 2): a deterministic check that no
 * keyed answer statement from the package's assessment items appears in any LEARNER-FACING field of the lesson
 * candidate (body, learner action, hints, text alternative, offline note, fallback, media text, teaching blocks,
 * formative item prompts/options, scene feedback). Teacher-only `expectedObservation`, formative keys and option feedback are excluded: they are local feedback the
 * contract allows in CHECK_UNDERSTANDING / PRACTICE scenes.
 *
 * It matches answer STATEMENTS (a selected-response correct option, a model answer, each explanation sentence), never bare
 * numbers: a worked example legitimately shows numbers. Validation only; it changes nothing and gates nothing by itself.
 */
import type { CandidateLessonV2 } from "@/lib/curriculum/v2/contract";
import { formativeKeyPaths } from "@/lib/learner-experience/keylessFormative";
import { plainMath } from "./statements";

export type KeyedAnswer = Readonly<{ itemId: string; statements: readonly string[] }>;
export type AnswerLeak = Readonly<{ itemId: string; sceneId: string; field: string; statement: string }>;

const norm = (s: string) => plainMath(s).toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9/'×÷=+\-. ]+/g, " ").replace(/\s+/g, " ").trim();
/** Statements shorter than this are too generic to attribute (e.g. "Yes", "3/8"). */
export const MIN_STATEMENT_CHARS = 18;

type Field = { field: string; text: string };
function learnerFields(scene: CandidateLessonV2["scenes"][number]): Field[] {
  const out: Field[] = [
    { field: "content.body", text: scene.content.body }, { field: "learnerAction", text: scene.learnerAction },
    ...scene.hints.map((h, i) => ({ field: `hints[${i}]`, text: h })),
    { field: "accessibility.textAlternative", text: scene.accessibility.textAlternative }, { field: "offline.note", text: scene.offline.note },
  ];
  (scene.content.keyPoints ?? []).forEach((k, i) => out.push({ field: `content.keyPoints[${i}]`, text: k }));
  for (const [band, v] of Object.entries(scene.content.ageVariants ?? {})) if (v) out.push({ field: `content.ageVariants.${band}`, text: `${v.body} ${(v.keyPoints ?? []).join(" ")}` });
  if (scene.feedback) out.push({ field: "feedback", text: `${scene.feedback.onSuccess} ${scene.feedback.onStruggle}` });
  if (scene.fallback) out.push({ field: "fallback.content", text: scene.fallback.content });
  for (const m of scene.media ?? []) out.push({ field: `media.${m.id}`, text: `${m.description} ${m.altText} ${m.transcript ?? ""}` });
  const i = scene.interaction;
  if (i.kind === "SINGLE_CHOICE") i.items.forEach(item => out.push({ field: `interaction.${item.id}`, text: `${item.prompt} ${item.options.map(o => o.text).join(" ")}` }));
  if (i.kind === "FREE_RESPONSE") i.prompts.forEach(p => out.push({ field: `interaction.${p.id}`, text: p.prompt }));
  if ("prompt" in i) out.push({ field: "interaction.prompt", text: `${i.prompt} ${i.elements.join(" ")}` });
  if (i.kind === "DIAGRAM_REVEAL") i.steps.forEach(s => out.push({ field: `interaction.${s.id}`, text: `${s.label} ${s.description}` }));
  if (scene.teaching) out.push({ field: "teaching.blocks", text: JSON.stringify(scene.teaching) });
  return out;
}

export function answerStatements(item: { key: { kind: string; correctOptionId?: string }; options?: readonly { optionId: string; text: string }[]; explanation?: string; modelAnswer?: string }): string[] {
  const out: string[] = [];
  if (item.key.kind === "SINGLE_SELECT") { const correct = item.options?.find(o => o.optionId === item.key.correctOptionId); if (correct) out.push(correct.text); }
  if (item.modelAnswer) out.push(item.modelAnswer);
  if (item.explanation) out.push(...item.explanation.split(/(?<=[.!?])\s+/));
  return out.map(norm).filter(s => s.length >= MIN_STATEMENT_CHARS);
}

/**
 * Formative option feedback (Atlas F1): released after a response, one item at a time, so it may explain its OWN item's
 * answer, but it must never carry another item's answer. `ownItemId` exempts only that item's statements.
 */
function optionFeedbackFields(scene: CandidateLessonV2["scenes"][number]): (Field & { ownItemId: string })[] {
  const i = scene.interaction;
  return i.kind === "SINGLE_CHOICE" ? i.items.flatMap(item => item.options.map(o => ({ field: `interaction.${item.id}.option.${o.id}.feedback`, text: o.feedback, ownItemId: item.id }))) : [];
}

export function findAnswerLeaks(candidate: CandidateLessonV2, answers: readonly KeyedAnswer[]): AnswerLeak[] {
  const leaks: AnswerLeak[] = [];
  for (const scene of candidate.scenes) for (const { field, text, ownItemId } of [...learnerFields(scene), ...optionFeedbackFields(scene)] as (Field & { ownItemId?: string })[]) {
    const haystack = norm(text);
    for (const a of answers) if (a.itemId !== ownItemId) for (const statement of a.statements) if (statement.length >= MIN_STATEMENT_CHARS && haystack.includes(statement)) leaks.push({ itemId: a.itemId, sceneId: scene.id, field, statement });
  }
  return leaks;
}

/** Scenes where the learner works without help: their learner-facing text may not carry an answer marker at all. */
const INDEPENDENT_PURPOSES: ReadonlySet<string> = new Set(["INDEPENDENT_PRACTICE", "APPLY", "ASSESS_MASTERY"]);
const INDEPENDENT_TEACHING_PHASES: ReadonlySet<string> = new Set(["PRACTICE_INDEPENDENTLY", "APPLY", "REASON", "CONSTRUCT", "ASSESS", "BUILD_INDEPENDENTLY", "TEST", "REFINE"]);
/** "Key: …", "Answer = …", "Answers: …", "Solution: …" (a teacher key written into a learner field). */
export const ANSWER_MARKER = /\b(?:answer\s*key|keys?|answers?|solutions?)\s*[:=]/i;

/** Independent scenes whose own task answer is written into a learner-facing field (AU-3R1 item 2: "Key: No. 2 equal groups of 5"). */
export function findAnswerMarkerLeaks(candidate: CandidateLessonV2): AnswerLeak[] {
  const leaks: AnswerLeak[] = [];
  for (const scene of candidate.scenes) {
    const independent = INDEPENDENT_PURPOSES.has(scene.purpose) || (scene.teaching !== undefined && INDEPENDENT_TEACHING_PHASES.has(scene.teaching.phase));
    if (!independent) continue;
    for (const { field, text } of learnerFields(scene)) { const m = text.match(ANSWER_MARKER); if (m) leaks.push({ itemId: "(scene task)", sceneId: scene.id, field, statement: text.slice(m.index ?? 0, (m.index ?? 0) + 80) }); }
  }
  return leaks;
}

/**
 * Atlas F1 (2026-11-20): a PRE-RESPONSE learner payload (the JSON sent, cached or hydrated before the learner answers) must
 * carry no formative correctness. Findings: any key-bearing field (correctIndex, feedback, optionFeedback, formativeKey...)
 * and any authored formative option feedback text found anywhere in the serialized payload (the sentinel check: a feedback
 * string can only arrive through a leak, whatever the field is called).
 */
export function findPreResponseLeaks(payload: unknown, candidate: CandidateLessonV2): AnswerLeak[] {
  const leaks: AnswerLeak[] = formativeKeyPaths(payload).map((field) => ({ itemId: "(key field)", sceneId: "(payload)", field, statement: field }));
  const serialized = norm(JSON.stringify(payload ?? null));
  for (const scene of candidate.scenes) {
    const i = scene.interaction;
    if (i.kind !== "SINGLE_CHOICE") continue;
    for (const item of i.items) for (const option of item.options) {
      const feedback = norm(option.feedback);
      if (feedback.length >= MIN_STATEMENT_CHARS && serialized.includes(feedback)) leaks.push({ itemId: item.id, sceneId: scene.id, field: `option.${option.id}.feedback`, statement: option.feedback.slice(0, 80) });
    }
  }
  return leaks;
}
