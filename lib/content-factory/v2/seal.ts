/**
 * M1 C2/C9: deterministic SEAL step for model-authored drafts (T1 12-14). Atlas 12-14: C9 design ACCEPT for
 * deterministic integrity fields only, under these conditions, each enforced here BEFORE any hash is computed:
 *  1. strictly reject unknown fields and any supplied integrity field at every depth;
 *  2. never repair authorship, audience, pedagogical values, order, identifiers, authority or references
 *     (nothing is added, defaulted, reordered or rebound; an unbound reference is refused, not fixed);
 *  3. bind exact item versions first, then the dependent form, with the existing trusted hash functions;
 *  4. the unchanged strict validators run afterwards (parseResourceDraft, validateArtifact).
 *
 * Why: the strict validators recompute every integrity hash and refuse on mismatch, a model cannot compute sha256, and
 * nothing on the model path sealed, so every generated assessment failed whatever its content (canary-2 blocker).
 */
import { ZodError, type ZodType } from "zod";
import { hashDefinition, hashForm, hashItem, hashScoringSpec } from "@/lib/assessment/v2/hash";
import {
  assessmentDefinitionCandidateSchema, assessmentFormCandidateSchema, assessmentItemCandidateSchema, protectedScoringCandidateSchema,
} from "@/lib/assessment/v2/parse";
import { hashActivityDefinition } from "@/lib/activity-definition/v1/hash";
import { activityDefinitionSchema } from "@/lib/activity-definition/v1/validator";
import type { ActivityDefinitionV1 } from "@/lib/activity-definition/v1/types";

export const SEAL_VERSION = "factory-seal/1.1.0" as const;

/** Every integrity field the seal computes, by location. The contract generator removes exactly these. */
export const SEALED_FIELDS = Object.freeze({
  assessmentDefinition: ["contentHash"],
  assessmentItem: ["itemHash", "scoringSpecHash"],
  assessmentForm: ["formHash"],
  assessmentFormDefinitionPin: ["contentHash"],
  assessmentFormItemPin: ["itemHash"],
  activity: ["contentHash"],
} as const);
/** Integrity key names. No authored payload may carry one at ANY depth (the schemas use these names only for seals). */
export const INTEGRITY_KEYS: ReadonlySet<string> = new Set<string>(Object.values(SEALED_FIELDS).flat());
/** Placeholder used only inside the pre-seal strict parse; never emitted. */
const PLACEHOLDER = "0".repeat(64);

export class SealRefusal extends Error {
  constructor(readonly codes: readonly string[]) { super(`factory_seal_refused:${codes.join(",")}`); }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

/** Condition 1a: any integrity key anywhere in the authored payload. The path is reported, never the value. */
function suppliedIntegrity(value: unknown, path: string, out: string[]): void {
  if (Array.isArray(value)) { value.forEach((v, i) => suppliedIntegrity(v, `${path}[${i}]`, out)); return; }
  if (!isObj(value)) return;
  for (const [k, v] of Object.entries(value)) {
    const at = path ? `${path}.${k}` : k;
    if (INTEGRITY_KEYS.has(k)) out.push(`seal_field_authored:${at}`);
    suppliedIntegrity(v, at, out);
  }
}
/** Condition 1b: the exact strict schema, with placeholder seals, BEFORE sealing. Unknown keys and bad shapes refused. */
function strict(schema: ZodType, value: unknown, at: string, out: string[]): void {
  try { schema.parse(value); } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    for (const issue of error.issues.slice(0, 12)) out.push(`seal_schema_${issue.code}@${[at, ...issue.path].join(".")}`);
  }
}
const refuseIf = (codes: string[]) => { if (codes.length) throw new SealRefusal(codes); };

/** Seal an ASSESSMENT payload {kind, definition, form, items, specs}. Returns a new payload; never mutates the input. */
export function sealAssessmentPayload(payload: Obj): Obj {
  const codes: string[] = [];
  suppliedIntegrity(payload, "", codes);
  refuseIf(codes);
  const { definition, form, items, specs } = payload;
  if (!isObj(definition)) codes.push("seal_schema_invalid_type@definition");
  if (!isObj(form)) codes.push("seal_schema_invalid_type@form");
  if (!Array.isArray(items) || !items.every(isObj)) codes.push("seal_schema_invalid_type@items");
  if (!Array.isArray(specs) || !specs.every(isObj)) codes.push("seal_schema_invalid_type@specs");
  refuseIf(codes);
  const d = definition as Obj, f = form as Obj, its = items as Obj[], sps = specs as Obj[];

  // 1b. strict shapes with placeholder seals (unknown keys anywhere refused by the strict schemas).
  strict(assessmentDefinitionCandidateSchema, { ...d, contentHash: PLACEHOLDER }, "definition", codes);
  its.forEach((it, i) => strict(assessmentItemCandidateSchema, { ...it, itemHash: PLACEHOLDER, scoringSpecHash: PLACEHOLDER }, `items[${i}]`, codes));
  sps.forEach((sp, i) => strict(protectedScoringCandidateSchema, sp, `specs[${i}]`, codes));
  const formProbe: Obj = { ...f, formHash: PLACEHOLDER,
    definition: isObj(f.definition) ? { ...f.definition, contentHash: PLACEHOLDER } : f.definition,
    items: Array.isArray(f.items) ? f.items.map((r) => (isObj(r) ? { ...r, itemHash: PLACEHOLDER } : r)) : f.items };
  strict(assessmentFormCandidateSchema, formProbe, "form", codes);
  refuseIf(codes);

  // 2. references must already be exact; nothing is rebound.
  const key = (id: unknown, v: unknown) => `${String(id)}@${String(v)}`;
  const itemKeys = its.map((it) => key(it.itemId, it.version));
  itemKeys.forEach((k, i) => { if (itemKeys.indexOf(k) !== i) codes.push(`seal_item_duplicate:items[${i}]`); });
  const specKeys = sps.map((sp) => key(sp.itemId, sp.itemVersion));
  specKeys.forEach((k, i) => {
    if (specKeys.indexOf(k) !== i) codes.push(`seal_spec_duplicate:specs[${i}]`);
    if (!itemKeys.includes(k)) codes.push(`seal_spec_unbound:specs[${i}]`);
  });
  itemKeys.forEach((k, i) => { if (!specKeys.includes(k)) codes.push(`seal_spec_missing:items[${i}]`); });
  const fd = f.definition as Obj;
  if (fd.definitionId !== d.definitionId || fd.version !== d.version) codes.push("seal_form_definition_unbound:form.definition");
  const refs = f.items as Obj[];
  refs.forEach((r, i) => { if (!itemKeys.includes(key(r.itemId, r.itemVersion))) codes.push(`seal_form_item_unbound:form.items[${i}]`); });
  refuseIf(codes);

  // 3. seal: definition, then each exact item version (its spec hash first), then the form that pins them.
  const sealedDefinition = { ...d, contentHash: hashDefinition(d as never) };
  const sealedItems = its.map((it) => {
    const spec = sps[specKeys.indexOf(key(it.itemId, it.version))];
    const withSpec = { ...it, scoringSpecHash: hashScoringSpec(spec as never) };
    return { ...withSpec, itemHash: hashItem(withSpec as never) };
  });
  const pinned: Obj = { ...f,
    definition: { ...fd, contentHash: sealedDefinition.contentHash },
    items: refs.map((r) => ({ ...r, itemHash: sealedItems[itemKeys.indexOf(key(r.itemId, r.itemVersion))].itemHash })) };
  return { ...payload, definition: sealedDefinition, items: sealedItems, form: { ...pinned, formHash: hashForm(pinned as never) } };
}

/** Seal an ACTIVITY payload {kind, definition}. */
export function sealActivityPayload(payload: Obj): Obj {
  const codes: string[] = [];
  suppliedIntegrity(payload, "", codes);
  refuseIf(codes);
  const { definition } = payload;
  if (!isObj(definition)) throw new SealRefusal(["seal_schema_invalid_type@definition"]);
  strict(activityDefinitionSchema, { ...definition, contentHash: PLACEHOLDER }, "definition", codes);
  refuseIf(codes);
  return { ...payload, definition: { ...definition, contentHash: hashActivityDefinition({ ...definition, contentHash: "" } as unknown as ActivityDefinitionV1) } };
}

/**
 * Seal one model-authored ResourceDraft envelope {id, version, payload}. Kinds with no integrity field (DOCUMENT) are
 * still refused if they supply an integrity key anywhere; otherwise they pass through unchanged. Envelope keys are
 * checked by the manager (generator_envelope_field_forbidden).
 */
export function sealResourceDraft(draft: unknown): unknown {
  if (!isObj(draft) || !isObj(draft.payload)) return draft;
  const p = draft.payload;
  if (p.kind === "ASSESSMENT") return { ...draft, payload: sealAssessmentPayload(p) };
  if (p.kind === "ACTIVITY") return { ...draft, payload: sealActivityPayload(p) };
  const codes: string[] = [];
  suppliedIntegrity(p, "", codes);
  refuseIf(codes);
  return draft;
}
