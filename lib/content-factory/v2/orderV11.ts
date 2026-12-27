import { z } from "zod";

/**
 * Governed factory order schema 1.1.0 (CoS 12-07, approved; answers the owner's ChatGPT REVISE of the obj4 order).
 * ADDITIVE over 1.0.0: a 1.0.0 order may not use any field below (each new field requires schemaVersion 1.1.0), and every
 * field is ENFORCED, never decorative:
 *  - delivery windows: every measured evidence task sits in exactly one declared window, and each window lists exactly
 *    its tasks; a sequence `window` must agree with its resource's tasks;
 *  - ENRICHMENT_OPTIONAL holds only optional EXTENSION tasks (never counted toward the objective);
 *  - measuredEvidence=false is only for unscored, item-free instruction and has no window;
 *  - marking authority is Assessment V2, and a teacher mark is never authoritative on its own;
 *  - detection probes name real tasks and meet the governed distinct-representation minimum;
 *  - watch-for patterns are NOT governed signals and never mapped to mastery or resolution;
 *  - safety controls carry ids that must each have a registered enforcer before a plan is live-eligible.
 */
export const ORDER_V10 = "liberialearn-governed-factory-order/1.0.0" as const;
export const ORDER_V11 = "liberialearn-governed-factory-order/1.1.0" as const;
export const ENRICHMENT_WINDOW = "ENRICHMENT_OPTIONAL";

const text = z.string().trim().min(1);
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const windowId = z.string().regex(/^[A-Z][A-Z0-9_]*$/);

export const deliveryWindowSchema = z.strictObject({ minutes: z.number().int().positive().optional(), when: text.optional(),
  evidence: z.array(id).min(1), note: text.optional() });
/** `accommodations` is the one non-window key (owner: accommodations apply across windows). */
export const deliveryWindowsSchema = z.object({ accommodations: z.array(text).min(1).optional() }).catchall(deliveryWindowSchema);
export const detectionProbeSchema = z.strictObject({ evidenceId: id, representation: text, items: z.number().int().positive(),
  responseType: z.enum(["PRODUCED", "SELECTED", "EXPLANATION"]), role: text.optional() });
export const markingAuthoritySchema = z.strictObject({
  authority: z.literal("ASSESSMENT_V2"), teacherMarkAuthoritative: z.literal(false),
  bindTo: z.array(z.enum(["learnerId", "attemptId", "exactContentVersion", "answerKeyVersion", "rubricVersion", "markingPolicy"])).min(1),
  rubricGraders: text, partialCredit: text, rule: text,
  /** Owner ChatGPT REVISE of AR1 v7 (C4): the scoring basis. Leading token is enforced; prose may follow after ": ". */
  scoringPolicy: z.string().regex(/^(KEYED|ANALYTIC_RUBRIC)(: .+)?$/).optional(),
});
export const scoringBasisOf = (policy: string | undefined) => policy === undefined ? null : policy.split(":")[0] as "KEYED" | "ANALYTIC_RUBRIC";
export const safetyControlSchema = z.strictObject({ id: z.string().regex(/^S[0-9]+-[A-Z0-9-]+$/), check: text, enforcedBy: text });
export const watchForSchema = z.strictObject({ id, governed: z.literal(false), pattern: text, whereToWatch: z.array(id).min(1), teacherResponse: text });

/** The fields 1.1.0 adds, by location. Used to refuse them on a 1.0.0 order. */
export const V11_FIELDS = {
  requirements: ["deliveryWindows"], evidence: ["deliveryWindow", "measuredEvidence", "note", "requiresProducedReversalProbe"],
  sequence: ["window", "dueRule"], misconceptions: ["detectionProbes"], assessments: ["markingAuthority"],
  support: ["contexts", "teacherGuideMustInclude", "watchFor"],
} as const;

type Ev = { id: string; resourceId: string; items: number; kind: string; scoring: string; optional?: boolean;
  deliveryWindow?: string | null; measuredEvidence?: false; requiresProducedReversalProbe?: boolean };
type OrderLike = {
  schemaVersion: string; evidence: Ev[];
  sequence: { resourceId: string; window?: string; dueRule?: string }[];
  misconceptions: Record<string, { minimumDistinctDetections: number; detectionProbes?: z.infer<typeof detectionProbeSchema>[] }>;
  requirements: { assessments: { id: string; rubricRequired: boolean; keyRequired: boolean; markingAuthority?: unknown }[]; safety: (string | z.infer<typeof safetyControlSchema>)[];
    deliveryWindows?: z.infer<typeof deliveryWindowsSchema> };
  support: { watchFor?: z.infer<typeof watchForSchema>[] };
};

const has = (o: object, key: string) => Object.hasOwn(o, key);

/** Semantic rules. Returns problem codes (empty = valid). `governedSignals` are the release cell's governed misconception ids. */
export function orderV11Problems(order: OrderLike, governedSignals: readonly string[]): string[] {
  const problems: string[] = [];
  const v11 = order.schemaVersion === ORDER_V11;
  if (!v11) {
    const used = [
      ...V11_FIELDS.requirements.filter((k) => has(order.requirements, k)).map((k) => `requirements.${k}`),
      ...order.evidence.flatMap((e) => V11_FIELDS.evidence.filter((k) => has(e, k)).map((k) => `evidence.${e.id}.${k}`)),
      ...order.sequence.flatMap((s) => V11_FIELDS.sequence.filter((k) => has(s, k)).map((k) => `sequence.${s.resourceId}.${k}`)),
      ...Object.entries(order.misconceptions).flatMap(([sid, m]) => V11_FIELDS.misconceptions.filter((k) => has(m, k)).map((k) => `misconceptions.${sid}.${k}`)),
      ...order.requirements.assessments.flatMap((a) => V11_FIELDS.assessments.filter((k) => has(a, k)).map((k) => `assessments.${a.id}.${k}`)),
      ...V11_FIELDS.support.filter((k) => has(order.support, k)).map((k) => `support.${k}`),
      ...order.requirements.safety.filter((s) => typeof s !== "string").map((_, i) => `requirements.safety.${i}`),
    ];
    return used.map((p) => `v11_field_requires_schema_1_1_0:${p}`);
  }

  const evidence = new Map(order.evidence.map((e) => [e.id, e]));
  // Delivery windows (required in 1.1.0).
  const dw = order.requirements.deliveryWindows;
  if (!dw) problems.push("delivery_windows_missing");
  const windows = new Map(Object.entries(dw ?? {}).filter(([k]) => k !== "accommodations") as [string, z.infer<typeof deliveryWindowSchema>][]);
  for (const k of windows.keys()) if (!/^[A-Z][A-Z0-9_]*$/.test(k)) problems.push(`delivery_window_id_invalid:${k}`);
  for (const e of order.evidence) {
    if (e.measuredEvidence === false) {
      if (e.items !== 0 || e.scoring !== "NOT_SCORED") problems.push(`unmeasured_evidence_must_be_unscored_and_item_free:${e.id}`);
      if (e.deliveryWindow) problems.push(`unmeasured_evidence_has_window:${e.id}`);
      continue;
    }
    if (!e.deliveryWindow) { problems.push(`evidence_window_missing:${e.id}`); continue; }
    if (!windows.has(e.deliveryWindow)) problems.push(`evidence_window_unknown:${e.id}:${e.deliveryWindow}`);
  }
  for (const [w, def] of windows) {
    const declared = new Set(def.evidence), actual = new Set(order.evidence.filter((e) => e.deliveryWindow === w).map((e) => e.id));
    for (const x of declared) if (!actual.has(x)) problems.push(`window_lists_foreign_evidence:${w}:${x}`);
    for (const x of actual) if (!declared.has(x)) problems.push(`window_omits_evidence:${w}:${x}`);
    if (w === ENRICHMENT_WINDOW) for (const x of def.evidence) {
      const e = evidence.get(x);
      if (e && !(e.optional === true && e.kind === "EXTENSION")) problems.push(`enrichment_must_be_optional_extension:${x}`);
    }
  }
  for (const e of order.evidence) if (e.kind === "EXTENSION" && e.measuredEvidence !== false && e.deliveryWindow !== ENRICHMENT_WINDOW)
    problems.push(`extension_outside_enrichment_window:${e.id}`);
  for (const s of order.sequence) if (s.window) {
    if (!windows.has(s.window)) problems.push(`sequence_window_unknown:${s.resourceId}:${s.window}`);
    for (const e of order.evidence.filter((x) => x.resourceId === s.resourceId && x.measuredEvidence !== false))
      if (e.deliveryWindow !== s.window) problems.push(`sequence_window_disagrees:${s.resourceId}:${e.id}`);
  }

  // Marking authority: required on every rubric-scored assessment; bound to learner and attempt.
  for (const a of order.requirements.assessments) {
    if (a.rubricRequired && !a.markingAuthority) problems.push(`marking_authority_missing:${a.id}`);
    const m = a.markingAuthority as z.infer<typeof markingAuthoritySchema> | undefined;
    if (m) for (const k of ["learnerId", "attemptId"] as const) if (!m.bindTo.includes(k)) problems.push(`marking_binding_missing:${a.id}:${k}`);
    // The declared scoring basis must agree with the assessment's flags and bind the matching protected artefact version.
    const basis = m ? scoringBasisOf(m.scoringPolicy) : null;
    if (m && basis === "KEYED") {
      if (!a.keyRequired || a.rubricRequired) problems.push(`scoring_policy_contradicts_flags:${a.id}:KEYED`);
      if (!m.bindTo.includes("answerKeyVersion")) problems.push(`marking_binding_missing:${a.id}:answerKeyVersion`);
      if (m.bindTo.includes("rubricVersion")) problems.push(`marking_binding_unused:${a.id}:rubricVersion`);
    }
    if (m && basis === "ANALYTIC_RUBRIC") {
      if (!a.rubricRequired) problems.push(`scoring_policy_contradicts_flags:${a.id}:ANALYTIC_RUBRIC`);
      if (!m.bindTo.includes("rubricVersion")) problems.push(`marking_binding_missing:${a.id}:rubricVersion`);
    }
  }

  // Detection probes: real tasks, and enough distinct representations for the governed minimum.
  for (const [sid, m] of Object.entries(order.misconceptions)) {
    if (!m.detectionProbes) continue;
    for (const p of m.detectionProbes) if (!evidence.has(p.evidenceId)) problems.push(`probe_evidence_unknown:${sid}:${p.evidenceId}`);
    const reps = new Set(m.detectionProbes.map((p) => p.representation)), tasks = new Set(m.detectionProbes.map((p) => p.evidenceId));
    if (reps.size < m.minimumDistinctDetections || tasks.size < m.minimumDistinctDetections) problems.push(`probes_below_minimum:${sid}`);
  }
  for (const e of order.evidence) if (e.requiresProducedReversalProbe
    && !Object.values(order.misconceptions).some((m) => m.detectionProbes?.some((p) => p.evidenceId === e.id && p.responseType === "PRODUCED")))
    problems.push(`produced_probe_missing:${e.id}`);

  // Watch-for: never a governed signal, never also mapped as a misconception, watched on real tasks.
  for (const w of order.support.watchFor ?? []) {
    if (governedSignals.includes(w.id) || has(order.misconceptions, w.id)) problems.push(`watch_for_is_governed:${w.id}`);
    for (const x of w.whereToWatch) if (!evidence.has(x)) problems.push(`watch_for_evidence_unknown:${w.id}:${x}`);
  }

  // Safety controls: objects with unique ids.
  const ids = order.requirements.safety.filter((s) => typeof s !== "string").map((s) => (s as { id: string }).id);
  if (new Set(ids).size !== ids.length) problems.push("safety_id_duplicated");
  return problems;
}

/**
 * Registered enforcers for 1.1.0 safety controls. A control is ENFORCED only when the code that enforces it is named here
 * (reviewed with it). Every other control is PENDING and blocks live eligibility. Both enforcers below gate
 * admissibleForInternalAcceptance in the live summary (Atlas factory REVISE #2); a run without their PASS is never admissible.
 */
export const SAFETY_ENFORCERS: Readonly<Record<string, string>> = Object.freeze({
  "S1-ANSWER-FREE-LEARNER": "lib/content-factory/v2/admissionEvidence.ts#checkAnswerProtection (factory-answer-protection@1.0.0)",
  "S4-AGE": "lib/content-factory/v2/admissionEvidence.ts#ageAppropriatenessOutcome (factory-age-appropriateness-review@1.0.0)",
  // REGISTRATION CANDIDATE (CoS 12-13): moved from AWAITING_ACCEPTANCE for Atlas's combined safety review on 8c8faa9c.
  // NOT accepted and NOT to be integrated unless Atlas ACCEPTs this exact change.
  "S2-PROTECTED-RESOURCES": "lib/content-factory/v2/safetyEnforcers.ts#checkProtectedResourceIsolation (factory-protected-resource-isolation@1.0.0)",
  "S3-FORM-B": "lib/content-factory/v2/safetyEnforcers.ts#checkProtectedOutputContainment (factory-protected-output-containment@1.0.0)",
  "S5-MATH": "lib/content-factory/v2/safetyEnforcers.ts#checkBlindAnswerVerification (factory-blind-answer-verification@1.1.0 + factory-worked-example-correctness@1.4.2)",
  "S6-DRAFT-ONLY": "lib/content-factory/v2/safetyEnforcers.ts#checkDraftOnlyAuthority (factory-draft-only-authority@1.0.0)",
});

/** Empty once every implemented enforcer is registered; kept so a future enforcer follows the same two-step path. */
export const SAFETY_ENFORCERS_AWAITING_ACCEPTANCE: Readonly<Record<string, string>> = Object.freeze({});
