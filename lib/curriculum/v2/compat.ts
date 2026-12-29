/**
 * Curriculum V2 → Lesson Player V2 compatibility (scene migration hierarchy level 1).
 *
 * Produces the Phase A LessonExperience the runtime already plays. This is also the learner
 * projection of a native artifact: reviewer/teacher fields (expected observations, misconception
 * notes, rationales, provenance, governance, gap list) never cross it, and mastery scenes carry
 * only governed item refs with no keys. Interactions the player cannot render are delivered
 * through their declared fallback, never re-typed as something they are not.
 */
import { LEARNING_EXPERIENCE_LINK_VERSION, type LearningExperienceLink } from "@/lib/learner-experience/links";
import { LESSON_EXPERIENCE_CONTRACT_VERSION, type LessonExperience, type Scene, type SceneInteraction, type SceneOffline } from "@/lib/learner-experience/types";
import type { CandidateScene, CurriculumLessonV2, ResolvedObjective } from "./contract";
import { RENDERABLE_INTERACTIONS } from "./deliverability";

const OFFLINE: Record<CandidateScene["offline"]["mode"], SceneOffline["mode"]> = {
  FULL_OFFLINE: "FULL", CACHED_ASSET_REQUIRED: "DEGRADED", ONLINE_ENHANCED: "DEGRADED", FALLBACK_REQUIRED: "DEGRADED",
};

/** Text joined into a learner body must be text: a stored structure is refused, never stringified. */
function textOf(value: unknown): string {
  if (typeof value !== "string") throw new Error("curriculum_v2_text_expected");
  return value;
}

/**
 * What the learner projection reads. An assembled CurriculumLessonV2 satisfies it; a candidate still
 * waiting for governed binding supplies a null release, which the projection carries as-is.
 */
export type LessonProjectionSource = Pick<CurriculumLessonV2, "identity" | "ageBand" | "scenes" | "labLinks" | "assessmentHandoffs" | "teachingVersions"> & Readonly<{
  objectives: readonly Pick<ResolvedObjective, "id" | "statement" | "conceptIds" | "standardCodes" | "skillIds">[];
  authoring: Readonly<{ releaseId: string | null; releaseIdentity: string | null }>;
}>;

/**
 * KEYLESS: the learner projection (default). Sent, cached and hydrated before any response, so a formative
 * multiple-choice item carries id, prompt and options only (`feedbackAuthority: "SERVER_REQUIRED"`); its key and
 * per-option feedback stay server/teacher-side and are released one answered item at a time (formativeFeedbackFor).
 * KEYED_REVIEWER: the reviewer/teacher preview only (instant local feedback for a human reviewing a draft). Never a
 * learner payload (Atlas F1, 2026-11-20).
 */
type FormativeKeys = "KEYLESS" | "KEYED_REVIEWER";

function interactionFor(scene: CandidateScene, lesson: LessonProjectionSource, keys: FormativeKeys): { interaction: SceneInteraction; completion: Scene["completion"]; body: string } {
  const interaction = scene.interaction;
  const fallbackBody = scene.fallback ? `${textOf(scene.content.body)}\n\n${textOf(scene.fallback.content)}` : scene.content.body;
  if (!RENDERABLE_INTERACTIONS.has(interaction.kind)) {
    // Declared intent without a renderer: deliver the explicit fallback as its declared kind (validation
    // guarantees one exists). A FREE_RESPONSE fallback is a real input that still collects the evidence.
    if (scene.fallback?.kind === "FREE_RESPONSE") {
      const responseKey = scene.evidence.kind !== "NONE" && scene.evidence.responses.length === 1 ? scene.evidence.responses[0].responseKey : `${scene.id}-response`;
      return { interaction: { kind: "FREE_RESPONSE", prompts: [{ id: responseKey, prompt: scene.fallback.content, minLength: 1 }] }, completion: { kind: "ALL_RESPONSES_WRITTEN" }, body: scene.content.body };
    }
    return { interaction: { kind: "NONE" }, completion: { kind: "VIEWED" }, body: fallbackBody };
  }
  // Required media the player cannot render: the fallback content is always part of the scene.
  const missingMedia = (scene.media ?? []).some((media) => media.requirement === "MEDIA_REQUIRED");
  const body = missingMedia && scene.fallback ? fallbackBody : scene.content.body;
  switch (interaction.kind) {
    case "DIAGRAM_REVEAL": return { interaction: { kind: "DIAGRAM_REVEAL", diagramId: scene.id, steps: interaction.steps.map(({ id, label, description }) => ({ id, label, description })) }, completion: { kind: "ALL_STEPS_REVEALED" }, body };
    case "SINGLE_CHOICE": return keys === "KEYLESS" ? {
      interaction: { kind: "MULTIPLE_CHOICE", feedbackAuthority: "SERVER_REQUIRED", items: interaction.items.map((item) => ({ id: item.id, prompt: item.prompt, options: item.options.map((option) => option.text) })) },
      completion: { kind: "ALL_ANSWERED" }, body,
    } : {
      interaction: {
        kind: "MULTIPLE_CHOICE",
        items: interaction.items.map((item) => {
          const correctIndex = item.options.findIndex((option) => option.id === item.formativeKey.expectedOptionId);
          const expected = item.options[correctIndex];
          const other = item.options.find((option) => option.id !== expected.id);
          // Every option keeps its own authored feedback, so each distractor answers its own misconception.
          return { id: item.id, prompt: item.prompt, options: item.options.map((option) => option.text), correctIndex, feedback: { correct: expected.feedback, incorrect: other?.feedback ?? scene.hints[0] ?? "Look again at the example." }, optionFeedback: item.options.map((option) => option.feedback) };
        }),
      },
      completion: { kind: "ALL_ANSWERED" }, body,
    };
    case "FREE_RESPONSE": return { interaction: { kind: "FREE_RESPONSE", prompts: interaction.prompts.map(({ id, prompt, minLength }) => ({ id, prompt, minLength })) }, completion: { kind: "ALL_RESPONSES_WRITTEN" }, body };
    case "LAB_LAUNCH": {
      const link = lesson.labLinks.find((entry) => entry.proposalId === interaction.labCandidateId);
      return { interaction: { kind: "LAB_LAUNCH", linkId: link?.link.linkId ?? interaction.labCandidateId }, completion: { kind: "LAB_RETURNED_OR_FALLBACK" }, body };
    }
    case "ASSESSMENT_HANDOFF": {
      const handoff = lesson.assessmentHandoffs.find((entry) => entry.requestId === interaction.assessmentRequestId)!;
      return {
        // Re-picked field by field: a stored artifact cannot smuggle a key into the learner's mastery scene.
        interaction: { kind: "ASSESSMENT_HANDOFF", assessment: { assessmentId: `${lesson.identity.lessonId}--${handoff.requestId}`, assessmentVersion: lesson.identity.version, player: "ASSESSMENT_PLAYER_V2", scoring: "SERVER_AUTHORITY", objectiveIds: handoff.objectiveIds, items: handoff.governedItems.map(({ itemId, itemVersion, prompt, options }) => ({ itemId, itemVersion, prompt, options: [...options] })) } },
        completion: { kind: "ALL_ANSWERED" }, body,
      };
    }
    default: return { interaction: { kind: "NONE" }, completion: { kind: "VIEWED" }, body };
  }
}

/** The learner projection: keyless before any response (Atlas F1). */
export function toLessonExperience(lesson: LessonProjectionSource): LessonExperience {
  return project(lesson, "KEYLESS");
}

/** Reviewer/teacher preview ONLY: formative items keep their key and per-option feedback for instant local feedback. */
export function toReviewerLessonExperience(lesson: LessonProjectionSource): LessonExperience {
  return project(lesson, "KEYED_REVIEWER");
}

export type FormativeFeedbackRelease = Readonly<{ itemId: string; optionId: string; matchesKey: boolean; feedback: string }>;

/**
 * Post-response, item-scoped release (server side): the feedback for the ONE option the learner chose on the ONE item
 * answered, and whether it matches that item's key. Nothing about any other item or option is returned, so answering
 * one item never makes another answer-readable. Unknown item or option fails closed.
 */
export function formativeFeedbackFor(scenes: readonly CandidateScene[], response: Readonly<{ itemId: string; selectedOptionId: string }>): FormativeFeedbackRelease {
  const items = scenes.flatMap((scene) => scene.interaction.kind === "SINGLE_CHOICE" ? scene.interaction.items : []);
  const matches = items.filter((entry) => entry.id === response.itemId);
  if (matches.length !== 1) throw new Error("formative_item_unknown");
  const option = matches[0].options.find((entry) => entry.id === response.selectedOptionId);
  if (!option) throw new Error("formative_option_unknown");
  return { itemId: matches[0].id, optionId: option.id, matchesKey: option.id === matches[0].formativeKey.expectedOptionId, feedback: option.feedback };
}

function project(lesson: LessonProjectionSource, keys: FormativeKeys): LessonExperience {
  const scenes: Scene[] = lesson.scenes.map((scene) => {
    const { interaction, completion, body } = interactionFor(scene, lesson, keys);
    const evidence: Scene["evidence"] = scene.evidence.kind === "NONE"
      ? { kind: "NONE" }
      : { kind: scene.evidence.kind, evidenceType: scene.evidence.evidenceType, objectiveIds: [...new Set(scene.evidence.responses.map((response) => response.objectiveId))] };
    // When the fallback became part of the scene body it must survive every age band the player can
    // select (Codex second-pass P1-4): a band's wording replaces the body, so it carries the fallback too.
    const carriesFallback = !!scene.fallback && body !== scene.content.body;
    const ageVariants = scene.content.ageVariants
      ? Object.fromEntries(Object.entries(scene.content.ageVariants).filter(([, variant]) => !!variant).map(([band, variant]) => [band, { body: carriesFallback ? `${textOf(variant!.body)}\n\n${textOf(scene.fallback!.content)}` : variant!.body, ...(variant!.keyPoints ? { keyPoints: variant!.keyPoints } : {}) }]))
      : undefined;
    return {
      id: scene.id,
      type: scene.type,
      title: scene.title,
      objectiveIds: scene.objectiveIds,
      content: { body, ...(scene.content.keyPoints ? { keyPoints: scene.content.keyPoints } : {}), ...(ageVariants ? { ageVariants } : {}) },
      interaction,
      tools: { allowed: scene.tools.requested.filter((tool) => !scene.tools.prohibited.includes(tool)), prohibited: scene.tools.prohibited },
      accessibility: {
        // A LAB scene's walkthrough (shown when the lab cannot open) is its declared fallback.
        textAlternative: scene.type === "LAB" && scene.fallback ? scene.fallback.content : scene.accessibility.textAlternative,
        // Pointer-only intents were replaced by their fallback above; a lab may still need a pointer.
        keyboardOperable: scene.interaction.kind !== "LAB_LAUNCH" || !!scene.fallback,
        reducedMotionSafe: !(scene.media ?? []).some((media) => (media.kind === "ANIMATION" || media.kind === "VIDEO" || media.kind === "INTERACTIVE_MODEL") && media.requirement !== "TEXT_FALLBACK") || scene.accessibility.reducedMotion === "STATIC_EQUIVALENT",
        captionsRequired: (scene.media ?? []).some((media) => media.kind === "VIDEO" || media.kind === "NARRATION"),
      },
      offline: { mode: OFFLINE[scene.offline.mode], fallback: scene.fallback?.content ?? scene.offline.note },
      evidence,
      completion,
      // V4 blocks are learner-safe formative content (validated; never present on a mastery scene).
      ...(scene.teaching && scene.type !== "MASTERY_CHECK" ? { teaching: scene.teaching } : {}),
    };
  });
  return {
    contractVersion: LESSON_EXPERIENCE_CONTRACT_VERSION,
    id: lesson.identity.lessonId,
    version: lesson.identity.version,
    title: lesson.identity.title,
    subject: lesson.identity.subject,
    grade: lesson.identity.grade,
    ageBand: lesson.ageBand,
    authority: { status: "CURRICULUM_V2_DRAFT", note: "Curriculum V2 draft. Requires exact-revision human review; not approved, not published.", candidateContentIds: [], releaseId: lesson.authoring.releaseId, releaseIdentity: lesson.authoring.releaseIdentity },
    objectives: lesson.objectives.map((objective) => ({ id: objective.id, statement: objective.statement, conceptId: objective.conceptIds[0] ?? objective.id, standardCodes: objective.standardCodes, skillIds: objective.skillIds })),
    scenes,
    // Not packageable while any scene needs an asset that has no governed source yet.
    offline: { packageable: lesson.scenes.every((scene) => (scene.offline.mode === "FULL_OFFLINE" || !!scene.fallback) && scene.offline.mode !== "CACHED_ASSET_REQUIRED" && !(scene.media ?? []).some((media) => media.requirement === "MEDIA_REQUIRED")), requiredAssets: [] },
    ...(lesson.teachingVersions !== undefined ? { teachingVersions: lesson.teachingVersions } : {}),
  };
}

/** The candidate lab links as Phase A links (always CANDIDATE). */
export function lessonLinks(lesson: CurriculumLessonV2): LearningExperienceLink[] {
  return lesson.labLinks.map((entry) => ({ ...entry.link, contractVersion: LEARNING_EXPERIENCE_LINK_VERSION }));
}
