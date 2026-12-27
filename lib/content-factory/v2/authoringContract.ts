/**
 * M1 C2(b): the authoring contract each per-resource prompt carries, GENERATED from the exact Zod schemas the validator
 * parses with (one source, so there's no drift). Contract text is deterministic; `contractDigest` is pinned by a test, so any
 * change to a validator schema surfaces as a deliberate, reviewed contract change.
 *
 * What JSON Schema cannot express (uniqueness, cross-object identity, the factory's own placement rules) is stated in
 * plain rules from RULES below. Those rules restate `validateArtifact` (quality.ts) and the assessment validators; they
 * never loosen them, and the validator remains the only authority.
 */
import type { LoadedOrderRules } from "./orderRules";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  assessmentDefinitionCandidateSchema, assessmentFormCandidateSchema, assessmentItemCandidateSchema, protectedScoringCandidateSchema,
} from "@/lib/assessment/v2/parse";
import { activityDefinitionSchema } from "@/lib/activity-definition/v1/validator";
import { documentSchema } from "./quality";
import { SEALED_FIELDS } from "./seal";
import type { UnitBlueprint } from "./blueprint";

export const AUTHORING_CONTRACT_VERSION = "factory-authoring-contract/1.0.0" as const;
/** Every schema refinement JSON Schema drops, and the RULES text that restates it (pinned by the outbound inventory test). */
export const LOST_IN_CONVERSION = Object.freeze([
  { source: "lib/assessment/v2/parse.ts:6 id / activity validator.ts:7 pin", constraint: "exact identity (trimmed; not latest/current/*)", rule: "Every identifier and version is exact" },
  { source: "lib/assessment/v2/parse.ts:9 ids / activity validator.ts:8 ids", constraint: "unique id arrays", rule: "Every array of identifiers or tags has no duplicates" },
  { source: "lib/assessment/v2/parse.ts:39 contextTags", constraint: "unique tags", rule: "Every array of identifiers or tags has no duplicates" },
  { source: "activity validator.ts:16 objectiveIds", constraint: "non-empty", rule: "definition.content.objectiveIds and definition.governance.provenanceRefs are non-empty" },
  { source: "activity validator.ts:27 provenanceRefs", constraint: "non-empty", rule: "definition.content.objectiveIds and definition.governance.provenanceRefs are non-empty" },
] as const);
export type AuthoredPayloadKind = "LESSON" | "ASSESSMENT" | "ACTIVITY" | "DOCUMENT";
type Resource = UnitBlueprint["resources"][number];

const ASSESSMENT_KINDS = new Set(["QUIZ", "SUMMATIVE", "RETENTION", "TRANSFER"]);
const ACTIVITY_KINDS = new Set(["CLASSWORK", "HOMEWORK", "PRACTICAL", "PROJECT"]);

/** The payload kind validateArtifact requires for a planned resource (quality.ts rules, restated). */
export function payloadKindFor(blueprint: UnitBlueprint, resource: Resource): AuthoredPayloadKind {
  if (resource.kind === "LESSON") return "LESSON";
  const itemBound = blueprint.assessmentPlan.some((t) => t.resourceId === resource.id && t.itemIds.length > 0);
  if (ASSESSMENT_KINDS.has(resource.kind)) return "ASSESSMENT";
  if (ACTIVITY_KINDS.has(resource.kind)) return itemBound ? "ASSESSMENT" : "ACTIVITY";
  if (resource.kind === "EXTENSION" && itemBound) return "ASSESSMENT";
  return "DOCUMENT";
}

/** The assessment purpose validateArtifact requires (quality.ts, restated). */
function assessmentPurpose(blueprint: UnitBlueprint, resource: Resource): string {
  if (resource.kind === "QUIZ") return blueprint.assessmentPlan.some((t) => t.resourceId === resource.id && t.kind === "PREREQUISITE_DIAGNOSTIC") ? "DIAGNOSTIC" : "FORMATIVE";
  return ({ SUMMATIVE: "SUMMATIVE", RETENTION: "RETENTION", TRANSFER: "TRANSFER" } as Record<string, string>)[resource.kind] ?? "FORMATIVE";
}

type Json = Record<string, unknown>;
const toJson = (schema: z.ZodType) => z.toJSONSchema(schema, { unrepresentable: "any" }) as Json;
/** Remove sealed fields from an object schema (properties and required) at a path of nested property names. */
function strip(schema: Json, path: readonly string[], fields: readonly string[]): void {
  let node: Json | undefined = schema;
  for (const key of path) {
    const props = node?.properties as Json | undefined;
    let next = props?.[key] as Json | undefined;
    if (next && next.type === "array" && next.items) next = next.items as Json;
    node = next;
  }
  if (!node) throw new Error(`authoring_contract_strip_path_missing:${path.join(".")}`);
  const props = node.properties as Json;
  for (const f of fields) {
    if (!(f in props)) throw new Error(`authoring_contract_sealed_field_missing:${[...path, f].join(".")}`);
    delete props[f];
  }
  node.required = (node.required as string[] | undefined)?.filter((r) => !fields.includes(r));
}

/** JSON Schemas for each payload kind, exactly as the validator parses them, minus the fields the factory seals. */
export function payloadSchemas(kind: Exclude<AuthoredPayloadKind, "LESSON">): Json {
  if (kind === "ASSESSMENT") {
    const definition = toJson(assessmentDefinitionCandidateSchema), item = toJson(assessmentItemCandidateSchema);
    const form = toJson(assessmentFormCandidateSchema), spec = toJson(protectedScoringCandidateSchema);
    strip(definition, [], SEALED_FIELDS.assessmentDefinition);
    strip(item, [], SEALED_FIELDS.assessmentItem);
    strip(form, [], SEALED_FIELDS.assessmentForm);
    strip(form, ["definition"], SEALED_FIELDS.assessmentFormDefinitionPin);
    strip(form, ["items"], SEALED_FIELDS.assessmentFormItemPin);
    return { definition, form, items: { type: "array", items: item }, specs: { type: "array", items: spec } };
  }
  if (kind === "ACTIVITY") {
    const definition = toJson(activityDefinitionSchema);
    strip(definition, [], SEALED_FIELDS.activity);
    return { definition };
  }
  return { document: toJson(documentSchema) };
}

/** Owner directive A3 (12-14), verbatim and INTERIM until T2's per-kind criteria (C5) replace it. */
export const INTERIM_COMPLETENESS: Readonly<Record<Exclude<AuthoredPayloadKind, "LESSON">, string>> = Object.freeze({
  ASSESSMENT: "ASSESSMENTS/ACTIVITIES: real stems, all options, validated answers, complete protected scoring, meaningful distractors, instructions and feedback, accessibility and paper/offline representations.",
  ACTIVITY: "ASSESSMENTS/ACTIVITIES: real stems, all options, validated answers, complete protected scoring, meaningful distractors, instructions and feedback, accessibility and paper/offline representations.",
  DOCUMENT: "DOCUMENTS: complete prose, not headings. TEACHER GUIDE: what and how to teach, examples, questions, expected responses, common mistakes with corrections, differentiation and intervention, administration and marking, materials and timing, offline/paper.",
});
const NO_SKELETON = "Write the finished material itself. Never return planning metadata, resource ids or objectives in place of content, empty sections, placeholders, deferrals (\"teacher creates\", \"generate later\", \"to be added\"), references to unavailable material, or generic text that does not teach.";

/** Rules the JSON Schema cannot carry, per kind, with the resource's own values filled in. */
export function contractRules(blueprint: UnitBlueprint, resource: Resource): string[] {
  const kind = payloadKindFor(blueprint, resource);
  const tasks = blueprint.assessmentPlan.filter((t) => t.resourceId === resource.id);
  const objectives = JSON.stringify(resource.objectiveIds);
  const common = [
    `Return exactly {"resources":[ONE object]} with keys id, version, payload only. id = ${JSON.stringify(resource.id)}; version = ${JSON.stringify(blueprint.version)}.`,
    `payload.kind = ${JSON.stringify(kind)}. Use no keys other than those in the schema (unknown keys are refused).`,
    "Never claim approval, human review, release or official grades.",
    // Refinements z.toJSONSchema cannot carry (Atlas C2: constraints lost in schema conversion), restated exactly:
    "Every identifier and version is exact: no leading or trailing spaces, and never \"latest\", \"current\" or \"*\". Every array of identifiers or tags has no duplicates.",
  ];
  if (kind === "ASSESSMENT") {
    const independent = ["SUMMATIVE", "RETENTION", "TRANSFER"].includes(resource.kind);
    return [...common,
      `Do NOT write these integrity fields; the factory computes them and refuses any you write: definition.${SEALED_FIELDS.assessmentDefinition.join(", ")}; items[].${SEALED_FIELDS.assessmentItem.join(", items[].")}; form.${SEALED_FIELDS.assessmentForm.join(", ")}; form.definition.${SEALED_FIELDS.assessmentFormDefinitionPin.join(", ")}; form.items[].${SEALED_FIELDS.assessmentFormItemPin.join(", ")}.`,
      `definition.grade = ${blueprint.grade}; definition.subject = ${JSON.stringify(blueprint.subject)}; definition.objectiveIds = ${objectives} (exactly these); definition.purpose = ${JSON.stringify(assessmentPurpose(blueprint, resource))}.`,
      ...(tasks.length ? [`Planned item ids (use exactly these, once each): ${JSON.stringify(tasks.flatMap((t) => t.itemIds))}.`] : []),
      "items and specs: one spec per item, same itemId and itemVersion; item ids unique. Every item's objectiveIds are among the definition's objectiveIds.",
      "form.definition names definition.definitionId and definition.version. form.items lists every item once (itemId, itemVersion) with points equal to that item's spec maxPoints.",
      "form.delivery.offlineDelivery = \"CAPTURE_ONLY\".",
      ...(independent ? ["Independent evidence: every item has hints [], feedbackPolicy.hints \"NONE\" and feedbackPolicy.correctAnswer \"NEVER\"."] : []),
      ...(resource.kind === "TRANSFER" ? ["Transfer: every item's context is \"NEW\" (a situation not rehearsed in the lesson)."] : []),
      "Answers, keys, accepted answers, rubrics and per-option feedback go ONLY in specs (protected); never in item stimulus text.",
      // The package check refuses a lesson example that discloses a live item; the lesson is written first, so its reader is told.
      "When a lesson is among the dependencies: no item repeats one of its examples or practice questions, and no keyed answer that is a fraction appears anywhere in the lesson. Choose new quantities.",
      // CoS C7 (12-14): the blind solver sees every keyed item of the package together.
      "No answer may appear in the learner-visible text of ANY keyed item in the package (not only its own item): blind solvers read all keyed items together."];
  }
  if (kind === "ACTIVITY") return [...common,
    `Do NOT write definition.${SEALED_FIELDS.activity.join(", ")}; the factory computes it and refuses any you write.`,
    `definition.activityId = ${JSON.stringify(resource.id)}; definition.version = ${JSON.stringify(blueprint.version)}; definition.kind = ${JSON.stringify(resource.kind)}; definition.content.objectiveIds = ${objectives}.`,
    "definition.governance reviewRefs, releaseRefs and lifecycleRefs are empty arrays.",
    "content.accessibility.supportsScreenReader = true and requiresColorVision = false.",
    "definition.content.objectiveIds and definition.governance.provenanceRefs are non-empty."];
  return [...common,
    `references: only ids from ${JSON.stringify(resource.dependsOn)} (this resource's hash dependencies).`,
    ...(resource.audience === "REVIEWER_ONLY" ? ["This resource is REVIEWER_ONLY (protected); it may contain keys and model answers."] : [])];
}

/** The full contract block for one planned resource. Deterministic for a given blueprint, resource and schemas. */
export function authoringContract(blueprint: UnitBlueprint, resource: Resource, loaded: LoadedOrderRules | null = null): { kind: AuthoredPayloadKind; text: string; digest: string } {
  const kind = payloadKindFor(blueprint, resource);
  if (kind === "LESSON") throw new Error("authoring_contract_lesson_uses_lesson_generator");
  const text = [
    `CONTRACT ${AUTHORING_CONTRACT_VERSION} for resource ${resource.id} (${resource.kind}, payload ${kind}).`,
    `JSON SCHEMA (generated from the validator):\n${JSON.stringify(payloadSchemas(kind))}`,
    `RULES:\n${contractRules(blueprint, resource).map((r, i) => `${i + 1}. ${r}`).join("\n")}`,
    completenessText(resource, kind, loaded),
  ].join("\n\n");
  return { kind, text, digest: contractDigest(kind) };
}

/** The bound order rules' per-resource completeness text (T2 C5 v1.0 for AR1), or the general A3 text. Ends with NO_SKELETON. */
export function completenessText(resource: Resource, kind: Exclude<AuthoredPayloadKind, "LESSON">, loaded: LoadedOrderRules | null): string {
  const c = loaded?.rules.completeness;
  const scoped = c?.resources[resource.id];
  return c && scoped
    ? `COMPLETENESS (${c.version}, ${c.author}; deterministic checks applied to this resource):\n${scoped}\n${c.common}\n${NO_SKELETON}`
    : `COMPLETENESS (general, owner directive A3):\n${INTERIM_COMPLETENESS[kind]}\n${NO_SKELETON}`;
}

/** Digest of a kind's schema part (independent of blueprint values). Pinned by test. */
export function contractDigest(kind: Exclude<AuthoredPayloadKind, "LESSON">): string {
  return createHash("sha256").update(`${AUTHORING_CONTRACT_VERSION}\n${JSON.stringify(payloadSchemas(kind))}`).digest("hex");
}
