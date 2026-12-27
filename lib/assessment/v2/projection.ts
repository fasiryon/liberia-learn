/**
 * Learner-safe projection. Built by ALLOW-LIST: only named learner fields are copied, so a new
 * protected field added to an item or spec can never leak by default. Answer keys, scoring rules,
 * hidden explanations, rubric descriptors and moderation notes never appear before the item's
 * feedback policy permits disclosure, and never appear in offline packages.
 *
 * Ordering and matching elements are presented in a per-attempt deterministic order derived from a
 * hash, never in authored order (authored order is often the key).
 */
import { createHash } from "crypto";
import { isIndependentAssessment, type DeliveryContext } from "./evidence";
import { hashDefinition, hashRelease } from "./hash";
import { itemTypeSpec } from "./itemTypes";
import type { DeliveryDecision } from "./release";
import type {
  AssessmentDefinitionV2,
  AssessmentReleaseV2,
  AssessmentFormV2,
  AssessmentItemV2,
  ChoiceOption,
  FeedbackReleasePolicy,
  ProtectedScoringSpec,
} from "./types";

export const LEARNER_ASSESSMENT_PROJECTION_VERSION = "learner-assessment.v2" as const;

export type LearnerItemV2 = Readonly<{
  itemId: string;
  itemVersion: string;
  itemType: AssessmentItemV2["itemType"];
  responseKind: string;
  prompt: string;
  context: string | null;
  resourceIds: readonly string[];
  options: readonly ChoiceOption[];
  orderingElements: readonly ChoiceOption[];
  matchingLeft: readonly ChoiceOption[];
  matchingRight: readonly ChoiceOption[];
  expectedUnit: string | null;
  learnerVisibleCriteria: readonly string[];
  /** Number of hints; text is served one at a time on request and recorded as assistance. */
  hintCount: number;
  maxResponseChars: number;
  points: number;
}>;

export type LearnerFormV2 = Readonly<{
  projectionVersion: typeof LEARNER_ASSESSMENT_PROJECTION_VERSION;
  formId: string;
  formVersion: string;
  attemptId: string;
  label: DeliveryDecision["label"];
  official: boolean;
  /**
   * Independent assessment (isIndependentAssessment): no hints, no tutor, and no explanation or key
   * until the whole attempt is closed. The player must honour it; the server enforces it.
   */
  independent: boolean;
  items: readonly LearnerItemV2[];
}>;

/** The delivery facts that decide independence: mode, officialness and the definition's purpose. */
export type IndependenceDelivery = Pick<DeliveryContext, "mode" | "official" | "purpose">;

/**
 * Independence from the authoritative classification, optionally tightened by the caller (e.g. the
 * value a form projection resolved). A caller can never relax an independent delivery.
 */
function independenceFor(delivery: IndependenceDelivery, tighten: boolean | undefined): boolean {
  if (!delivery) throw new Error("assessment_independence_delivery_required");
  const classified = isIndependentAssessment(delivery);
  if (classified && tighten === false) throw new Error("assessment_projection_independence_downgrade_forbidden");
  return classified || tighten === true;
}

/**
 * Hint access for one item. Independent deliveries block hints whatever the item policy says; in
 * practice an item offers hints only if its policy is ON_REQUEST and it has hints. Every hint served
 * must be recorded in the attempt's assistance record (SERVER_HINT_PROJECTION).
 */
export function hintAccessFor(item: Pick<AssessmentItemV2, "itemId" | "version" | "feedbackPolicy" | "hints">, decision: IndependenceDecision): "BLOCKED" | "ON_REQUEST" | "NONE" {
  if (issuedIndependence(decision, item)) return "BLOCKED";
  return item.feedbackPolicy.hints === "ON_REQUEST" && item.hints.length > 0 ? "ON_REQUEST" : "NONE";
}

function attemptOrder<T extends { optionId: string }>(values: readonly T[], attemptId: string, salt: string): T[] {
  const rank = (value: T) => createHash("sha256").update(`${attemptId}:${salt}:${value.optionId}`).digest("hex");
  return [...values].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
}

const copyOptions = (options: readonly ChoiceOption[]) => options.map((option) => Object.freeze({ optionId: option.optionId, text: option.text }));

/**
 * `independent` is required: during an independent assessment (official, or a diagnostic/summative/
 * retention/transfer/exam purpose) no hints are offered, matching the blocked AI Tutor (LL-AEP-001).
 * Prefer projectFormForLearner, which derives it from the delivery.
 */
export function projectItemForLearner(item: AssessmentItemV2, input: { attemptId: string; points: number; independent: boolean }): LearnerItemV2 {
  if (typeof input.independent !== "boolean") throw new Error("assessment_projection_independence_required");
  const typeSpec = itemTypeSpec(item.itemType);
  return Object.freeze({
    itemId: item.itemId,
    itemVersion: item.version,
    itemType: item.itemType,
    responseKind: typeSpec.responseKind,
    prompt: item.stimulus.prompt,
    context: item.stimulus.context,
    resourceIds: [...item.stimulus.resourceIds],
    options: copyOptions(item.stimulus.options),
    orderingElements: copyOptions(attemptOrder(item.stimulus.orderingElements, input.attemptId, `${item.itemId}:ordering`)),
    matchingLeft: copyOptions(item.stimulus.matchingLeft),
    matchingRight: copyOptions(attemptOrder(item.stimulus.matchingRight, input.attemptId, `${item.itemId}:matching`)),
    expectedUnit: item.stimulus.expectedUnit,
    learnerVisibleCriteria: [...item.stimulus.learnerVisibleCriteria],
    hintCount: item.feedbackPolicy.hints === "ON_REQUEST" && !input.independent ? item.hints.length : 0,
    maxResponseChars: typeSpec.maxResponseChars,
    points: input.points,
  });
}

type FormProjectionInput = Readonly<{
  form: AssessmentFormV2;
  /** The form's definition; bound by hash so its purpose cannot be substituted. */
  definition: AssessmentDefinitionV2;
  /**
   * The release being delivered (null only for an unreleased reviewer preview). The form and
   * definition must be the ones it released, so a form with another purpose cannot be projected
   * under it.
   */
  release: AssessmentReleaseV2 | null;
  items: ReadonlyMap<string, AssessmentItemV2>;
  attemptId: string;
  delivery: DeliveryDecision;
  /** Optional tightening only: `true` makes a practice delivery independent; `false` never relaxes one. */
  independent?: boolean;
}>;

/** Independence for a form delivery, from the authoritative classification (handoff F2). */
export function formDeliveryIndependence(input: Pick<FormProjectionInput, "form" | "definition" | "release" | "delivery" | "independent">): boolean {
  const { form, definition, release, delivery } = input;
  if (form.definition.definitionId !== definition.definitionId || form.definition.version !== definition.version
    || form.definition.contentHash !== definition.contentHash || hashDefinition(definition) !== definition.contentHash) throw new Error("assessment_projection_definition_mismatch");
  if (release) {
    if (release.form.formId !== form.formId || release.form.version !== form.version || release.form.formHash !== form.formHash
      || release.definition.definitionId !== definition.definitionId || release.definition.version !== definition.version
      || release.definition.contentHash !== definition.contentHash) throw new Error("assessment_projection_release_mismatch");
    if (hashRelease(release) !== release.releaseHash || delivery.releaseId !== release.releaseId || delivery.releaseHash !== release.releaseHash) {
      throw new Error("assessment_projection_release_mismatch");
    }
  } else if (delivery.mode !== "REVIEWER_PREVIEW" || delivery.releaseId !== null || delivery.releaseHash !== null) {
    throw new Error("assessment_projection_release_required");
  }
  return independenceFor({ mode: delivery.mode, official: delivery.official, purpose: definition.purpose }, input.independent);
}

/**
 * The only accepted input to hint access and disclosure: an independence decision issued here from a
 * hash-verified release, form and definition. Decisions live in process memory; a free-form or
 * deserialized object is refused, so a route cannot hand in its own idea of the purpose.
 */
export type IndependenceDecision = Readonly<{
  independent: boolean;
  releaseId: string | null;
  formId: string;
  formVersion: string;
  itemKeys: readonly string[];
}>;

const ISSUED_DECISIONS = new WeakSet<object>();

export function resolveFormIndependence(input: Pick<FormProjectionInput, "form" | "definition" | "release" | "delivery" | "independent">): IndependenceDecision {
  if (!input.delivery.allowed) throw new Error(`assessment_delivery_denied:${input.delivery.reason}`);
  const decision: IndependenceDecision = Object.freeze({
    independent: formDeliveryIndependence(input),
    releaseId: input.release?.releaseId ?? null,
    formId: input.form.formId,
    formVersion: input.form.version,
    itemKeys: Object.freeze(input.form.items.map((ref) => `${ref.itemId}@${ref.itemVersion}`)),
  });
  ISSUED_DECISIONS.add(decision);
  return decision;
}

function issuedIndependence(decision: IndependenceDecision, item: Pick<AssessmentItemV2, "itemId" | "version">): boolean {
  if (!decision || typeof decision !== "object" || !ISSUED_DECISIONS.has(decision)) throw new Error("assessment_independence_decision_unverified");
  if (!decision.itemKeys.includes(`${item.itemId}@${item.version}`)) throw new Error("assessment_independence_decision_item_mismatch");
  return decision.independent;
}

export function projectFormForLearner(input: FormProjectionInput): LearnerFormV2 {
  if (!input.delivery.allowed) throw new Error(`assessment_delivery_denied:${input.delivery.reason}`);
  const independent = formDeliveryIndependence(input);
  const refs = input.form.delivery.itemOrder === "FIXED"
    ? input.form.items
    : attemptOrder(input.form.items.map((ref) => ({ ...ref, optionId: ref.itemId })), input.attemptId, `${input.form.formId}:items`);
  return Object.freeze({
    projectionVersion: LEARNER_ASSESSMENT_PROJECTION_VERSION,
    formId: input.form.formId,
    formVersion: input.form.version,
    attemptId: input.attemptId,
    label: input.delivery.label,
    official: input.delivery.official,
    independent,
    items: Object.freeze(refs.map((ref) => {
      const item = input.items.get(`${ref.itemId}@${ref.itemVersion}`);
      if (!item || item.itemHash !== ref.itemHash) throw new Error("assessment_projection_item_pin_mismatch");
      return projectItemForLearner(item, { attemptId: input.attemptId, points: ref.points, independent });
    })),
  });
}

/**
 * Offline packages contain the pre-response projection only. Disclosures are never packaged:
 * a device holding the explanation or key before the learner answers would leak it to anyone with
 * the device. Official offline delivery requires the form to permit CAPTURE_ONLY.
 */
export function buildOfflineAssessmentPackage(input: FormProjectionInput): Readonly<{ kind: "OFFLINE_ASSESSMENT_PACKAGE"; capture: "CAPTURE_ONLY"; scoring: "SERVER_AFTER_SYNC"; form: LearnerFormV2 }> {
  if (input.form.delivery.offlineDelivery !== "CAPTURE_ONLY") throw new Error("assessment_offline_delivery_prohibited");
  if (input.delivery.mode === "REVIEWER_PREVIEW") throw new Error("assessment_offline_preview_prohibited");
  return Object.freeze({ kind: "OFFLINE_ASSESSMENT_PACKAGE", capture: "CAPTURE_ONLY", scoring: "SERVER_AFTER_SYNC", form: projectFormForLearner(input) });
}

export type DisclosurePhase = "BEFORE_RESPONSE" | "AFTER_RESPONSE" | "AFTER_ATTEMPT_CLOSED" | "AFTER_RELEASE_WINDOW";

const PHASE_RANK: Record<DisclosurePhase, number> = { BEFORE_RESPONSE: 0, AFTER_RESPONSE: 1, AFTER_ATTEMPT_CLOSED: 2, AFTER_RELEASE_WINDOW: 3 };

function permits(policy: FeedbackReleasePolicy["explanation"], phase: DisclosurePhase): boolean {
  if (policy === "NEVER") return false;
  return PHASE_RANK[phase] >= PHASE_RANK[policy];
}

/**
 * Post-response disclosure, decided on the server from the item policy, the attempt phase and the
 * delivery's independence. The returned object is the ONLY path by which explanation (worked
 * solution) or key material reaches a learner. The delivery is required so independence can never
 * default to "off".
 */
export function learnerDisclosure(item: AssessmentItemV2, spec: ProtectedScoringSpec, phase: DisclosurePhase, options: {
  /** Issued by resolveFormIndependence for the delivered release and form. */
  decision: IndependenceDecision;
  /** Server-side attempt status; the phase is checked against it, never taken on trust. */
  attemptStatus: "OPEN" | "SUBMITTED" | "CLOSED";
}): Readonly<{
  explanation: string | null;
  correctResponse: string | null;
}> {
  if (spec.itemId !== item.itemId || spec.itemVersion !== item.version) throw new Error("assessment_spec_item_mismatch");
  // During an independent assessment nothing is disclosed until the whole attempt is closed, so an
  // explanation for one item cannot help with the next.
  const independent = issuedIndependence(options?.decision, item);
  if (!["OPEN", "SUBMITTED", "CLOSED"].includes(options.attemptStatus)) throw new Error("assessment_disclosure_attempt_status_required");
  if (options.attemptStatus === "OPEN" && PHASE_RANK[phase] >= PHASE_RANK.AFTER_ATTEMPT_CLOSED) throw new Error("assessment_disclosure_attempt_still_open");
  if (independent && phase === "AFTER_RESPONSE") phase = "BEFORE_RESPONSE";
  const explanation = explanationReleased(item, spec, phase, options) ? spec.explanation : null;
  let correctResponse: string | null = null;
  if (permits(item.feedbackPolicy.correctAnswer, phase)) {
    const key = spec.key;
    if (key.kind === "SINGLE_SELECT") correctResponse = item.stimulus.options.find((option) => option.optionId === key.correctOptionId)?.text ?? null;
    else if (key.kind === "MULTI_SELECT") correctResponse = item.stimulus.options.filter((option) => key.correctOptionIds.includes(option.optionId)).map((option) => option.text).join("; ");
    else if (key.kind === "NUMERIC") correctResponse = `${key.key.value}${key.key.acceptedUnits[0] ? ` ${key.key.acceptedUnits[0]}` : ""}`;
    else if (key.kind === "SHORT_CONSTRUCTED") correctResponse = key.acceptedAnswers[0] ?? null;
    // Ordering, matching and rubric items disclose through the explanation only.
  }
  return Object.freeze({ explanation, correctResponse });
}

/** The shared release gate for explanation material (the worked explanation and per-option feedback). */
function explanationReleased(item: AssessmentItemV2, spec: ProtectedScoringSpec, phase: DisclosurePhase, options: { decision: IndependenceDecision; attemptStatus: "OPEN" | "SUBMITTED" | "CLOSED" }): boolean {
  if (spec.itemId !== item.itemId || spec.itemVersion !== item.version) throw new Error("assessment_spec_item_mismatch");
  if (!["OPEN", "SUBMITTED", "CLOSED"].includes(options.attemptStatus)) throw new Error("assessment_disclosure_attempt_status_required");
  if (options.attemptStatus === "OPEN" && PHASE_RANK[phase] >= PHASE_RANK.AFTER_ATTEMPT_CLOSED) throw new Error("assessment_disclosure_attempt_still_open");
  if (issuedIndependence(options?.decision, item) && phase === "AFTER_RESPONSE") phase = "BEFORE_RESPONSE";
  return permits(item.feedbackPolicy.explanation, phase);
}

/**
 * Targeted feedback for the WRONG options the learner chose (Package Contract v2 A2), released under the item's
 * explanation policy and the same independence rule as learnerDisclosure. Nothing for a correct option.
 */
export function learnerOptionFeedback(item: AssessmentItemV2, spec: ProtectedScoringSpec, phase: DisclosurePhase, options: {
  decision: IndependenceDecision; attemptStatus: "OPEN" | "SUBMITTED" | "CLOSED"; selectedOptionIds: readonly string[];
}): readonly Readonly<{ optionId: string; text: string }>[] {
  if (!explanationReleased(item, spec, phase, options)) return Object.freeze([]);
  return Object.freeze((spec.optionFeedback ?? []).filter((entry) => options.selectedOptionIds.includes(entry.optionId)).map((entry) => Object.freeze({ ...entry })));
}

/** Strings that must never appear in a pre-response learner payload for these items. */
export function protectedStrings(items: readonly AssessmentItemV2[], specs: readonly ProtectedScoringSpec[]): string[] {
  const secrets: string[] = [];
  for (const spec of specs) {
    const item = items.find((candidate) => candidate.itemId === spec.itemId && candidate.version === spec.itemVersion);
    const visible = item ? JSON.stringify(item.stimulus) : "";
    const add = (value: string | null | undefined) => {
      const text = value?.trim();
      // Short values (an option id, "3") can legitimately occur in learner text; only flag
      // distinctive secret strings that are not already part of the learner-visible stimulus.
      if (text && text.length >= 3 && !visible.includes(text)) secrets.push(text);
    };
    add(spec.explanation);
    spec.moderationNotes.forEach(add);
    (spec.optionFeedback ?? []).forEach((entry) => add(entry.text));
    add(spec.modelAnswer);
    if (spec.key.kind === "SHORT_CONSTRUCTED") spec.key.acceptedAnswers.forEach(add);
    if (spec.key.kind === "RUBRIC") spec.key.rubric.criteria.forEach((criterion) => criterion.levels.forEach((level) => add(level.descriptor)));
  }
  return secrets;
}

const LEAK_FIELD_PATTERN = /"(correctIndex|correctOptionIds?|correctOrder|acceptedAnswers|answerKey|scoringGuide|rubric|explanation|moderationNotes|misconceptionSignals|optionFeedback|modelAnswer|isCorrect|correctAnswer|absoluteTolerance|pairs)"\s*:/;

/** Throws if a learner payload carries protected field names or protected strings. */
export function assertLearnerSafe(payload: unknown, secrets: readonly string[]): void {
  const serialized = JSON.stringify(payload);
  const field = LEAK_FIELD_PATTERN.exec(serialized);
  if (field) throw new Error(`assessment_learner_payload_leak_field:${field[1]}`);
  for (const secret of secrets) if (serialized.includes(secret)) throw new Error("assessment_learner_payload_leak_value");
}
