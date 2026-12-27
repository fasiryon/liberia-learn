/**
 * C5 (owner "no skeleton acceptance", T2 C5 v1.0, 2026-12-14): deterministic substantive-completeness checks that apply
 * to EVERY resource. Per-resource D checks (T2 table) are layered on top; P (AI panel) and H (human) checks are separate.
 *
 * T2 rules honoured here:
 * - REJECT codes: PLAN_ONLY, EMPTY_REQUIRED, PLACEHOLDER, DELEGATED_AUTHORING, REF_UNRESOLVED, DEFERRED, FILLER.
 * - "Do not blacklist ordinary words": checks are structural (plan-field echo, empty containers, template tokens, exact
 *   objective/heading echoes, duplicated prose, unresolved ids). Delegation and deferral phrasing is REFERRED (not
 *   rejected) unless it is an unambiguous instruction to author missing required material later or elsewhere.
 * - REJECT dominates REFER; neither permits COMPLETE. Length is never a correctness proxy.
 * - Findings carry rule, resource, path and a short evidence excerpt for the human reviewer. They are reviewer-only
 *   diagnostics and are never placed in learner outputs or retry prompts.
 */
import { methodVerified } from "./teacherGuide";
import { plainMath, resultStatements, statesOnly, unreadMath, equations } from "./statements";
import type { LessonRequirements, MethodCheck } from "./orderRules";

export type CompletenessRule = "PLAN_ONLY" | "EMPTY_REQUIRED" | "PLACEHOLDER" | "DELEGATED_AUTHORING" | "REF_UNRESOLVED" | "DEFERRED" | "FILLER"
  | "ITEM_INCOMPLETE" | "KEY_INVALID" | "SCORING_UNMATCHED" | "POSITION_PATTERN" | "MISCONCEPTION_UNGOVERNED" | "SEQUENCE_INVALID";
export type CompletenessFinding = { rule: CompletenessRule; result: "REJECT" | "REFER"; resourceId: string; path: string; evidence: string };

/** Fields that belong to the plan (blueprint resource entries), never to authored content. */
const PLAN_FIELDS = new Set(["role", "objectiveIds", "dependsOn", "audience", "scaffold", "plannedKind", "resourcePlan", "deliveryWindow"]);
/** Structural metadata whose string values are not instructional prose. */
const NON_PROSE_KEYS = new Set(["id", "version", "kind", "contentHash", "itemHash", "formHash", "scoringSpecHash", "sha256", "objectiveId",
  "misconceptionId", "evidenceId", "type", "mode", "purpose", "unit", "locale", "sourceRef", "keyPolicy", "audience", "status",
  // T1 F4: identifier fields the strict schemas REQUIRE to repeat across definition, form, items and specs.
  "itemId", "itemVersion", "optionId", "criterionId", "rubricId", "rubricVersion", "formId", "definitionId", "scoringVersion", "schemaVersion",
  "objectiveIds", "nationalObjectiveIds", "extensionObjectiveIds", "misconceptionIds", "resourceIds", "curriculumSourceRefs", "releaseId", "releaseIdentity",
  "responsePattern", "hintId", "toolId", "randomizationPolicyId", "itemType", "cognitiveDemand", "kind"]);

const TEMPLATE_TOKEN = /\{\{[^}]*\}\}|<<[^>]*>>|\[(?:insert|add|todo|tbd|placeholder)[^\]]*\]|\bTODO\b|\bTBD\b|\bFIXME\b|lorem ipsum|\bxxx+\b|<placeholder>/i;
const DELEGATION = /\b(?:teachers?|educators?|instructors?)\s+(?:should|will|must|can|may|need to)\s+(?:create|write|design|develop|prepare|make|draw|invent|devise|compose)\b[^.]{0,80}\b(?:questions?|items?|diagrams?|examples?|worksheets?|exercises?|tasks?|activities|problems?|rubrics?|keys?|materials?)\b/i;
const DEFERRAL = /\b(?:will be|to be|are to be|shall be)\s+(?:generated|added|provided|written|created|developed|supplied)\s+(?:later|subsequently|in a (?:later|future)|separately|by the factory)\b|\bgenerate(?:d)? (?:later|subsequently)\b|\bcoming soon\b/i;

type Text = { path: string; text: string };

function walk(value: unknown, path: string, out: Text[], containers: { path: string; empty: boolean }[], planEchoes: string[], key?: string) {
  if (typeof value === "string") { if (!key || !NON_PROSE_KEYS.has(key)) out.push({ path, text: value }); return; }
  // T1 F4: array elements inherit their parent key, so objectiveIds[n] is still an identifier, not prose.
  if (Array.isArray(value)) { containers.push({ path, empty: value.length === 0 }); value.forEach((v, i) => walk(v, `${path}[${i}]`, out, containers, planEchoes, key)); return; }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    containers.push({ path, empty: entries.length === 0 });
    for (const [k, v] of entries) {
      // T1 F1: only at the payload's TOP level. Nested keys such as definition.objectiveIds and items[n].objectiveIds are
      // REQUIRED by the strict owner schemas, and the strict schemas (and the C9 seal) already refuse unknown nested keys.
      if (path === "payload" && PLAN_FIELDS.has(k)) planEchoes.push(`${path}.${k}`);
      // Exempt only the blank spelling of a unitless quantity, never nested content.
      if (key === "unit" && k === "base" && v === "" && (value as { kind?: unknown }).kind === "NONE") continue;
      walk(v, `${path}.${k}`, out, containers, planEchoes, k);
    }
  }
}

/** Where a quantity is marked as having no unit but still spells one. The frozen lesson schema (registry 1.1.0) allows it, so it is refused here. */
function unitContradictions(value: unknown, path: string): string[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((v, i) => unitContradictions(v, `${path}[${i}]`));
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => {
    const unit = v as { kind?: unknown; base?: unknown } | null;
    const here = k === "unit" && unit?.kind === "NONE" && typeof unit.base === "string" && unit.base !== "" ? [`${path}.unit.base`] : [];
    return [...here, ...unitContradictions(v, `${path}.${k}`)];
  });
}

/**
 * 12-15: per-scene accessibility and offline instructions the lesson schema REQUIRES on every scene; the same keyboard
 * path or offline note on each scene is correct, not duplicated filler. Exempt from the duplication rule ONLY: they are
 * still checked for emptiness, placeholders, deferral and delegation.
 */
const PER_SCENE_REQUIRED = /\.scenes\[\d+\]\.(?:accessibility\.keyboardPath|offline\.note)$/;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const excerpt = (s: string) => (s.length > 120 ? `${s.slice(0, 117)}...` : s);

export function checkSubstantiveCompleteness(input: {
  resourceId: string;
  payload: unknown;
  /** Paths (relative to payload) whose containers must be non-empty for this resource kind. */
  requiredNonEmpty?: readonly string[];
  /** Objective statements and plan headings: exact echoes of these are FILLER, not instruction. */
  planStatements?: readonly string[];
  /** Every resource/media/item id in the assembled package; a Map also pins each id's kind and version. */
  knownIds?: ReadonlySet<string> | ReadonlyMap<string, { kind: string; version: string }>;
  /** Payload paths holding REQUIRED references (dotted, relative to payload). A string or {id, version} or an array of them. */
  referencePaths?: readonly (string | { path: string; kind?: string })[];
}): CompletenessFinding[] {
  const findings: CompletenessFinding[] = [];
  const add = (rule: CompletenessRule, result: "REJECT" | "REFER", path: string, evidence: string) =>
    findings.push({ rule, result, resourceId: input.resourceId, path, evidence: excerpt(evidence) });
  const texts: Text[] = [], containers: { path: string; empty: boolean }[] = [], planEchoes: string[] = [];
  walk(input.payload, "payload", texts, containers, planEchoes);

  for (const p of planEchoes) add("PLAN_ONLY", "REJECT", p, "plan field present in authored payload");
  const prose = texts.filter((t) => t.text.trim().length > 0);
  if (prose.length === 0) add("EMPTY_REQUIRED", "REJECT", "payload", "no instructional text in payload");
  for (const t of texts) if (t.text.trim().length === 0) add("EMPTY_REQUIRED", "REJECT", t.path, "empty string");
  for (const p of unitContradictions(input.payload, "payload")) add("ITEM_INCOMPLETE", "REJECT", p, "a quantity without a unit must leave the unit spelling empty");
  for (const required of input.requiredNonEmpty ?? []) {
    const c = containers.find((x) => x.path === `payload.${required}`);
    if (!c) add("EMPTY_REQUIRED", "REJECT", `payload.${required}`, "required section absent");
    else if (c.empty) add("EMPTY_REQUIRED", "REJECT", c.path, "required section empty");
  }
  for (const t of prose) {
    if (TEMPLATE_TOKEN.test(t.text)) add("PLACEHOLDER", "REJECT", t.path, t.text);
    if (DEFERRAL.test(t.text)) add("DEFERRED", "REFER", t.path, t.text);
    if (DELEGATION.test(t.text)) add("DELEGATED_AUTHORING", "REFER", t.path, t.text);
  }
  const statements = new Set((input.planStatements ?? []).map(norm).filter((s) => s.length > 0));
  for (const t of prose) if (statements.has(norm(t.text))) add("FILLER", "REJECT", t.path, t.text);
  // Duplicated generic prose replacing distinct explanations: the same sentence-length text in 3+ places.
  const seen = new Map<string, string[]>();
  // Only real prose (contains whitespace) can be duplicated filler; hyphenated identifiers never count (T1 F4).
  for (const t of prose) { if (!/\s/.test(t.text.trim()) || PER_SCENE_REQUIRED.test(t.path)) continue; const n = norm(t.text); if (n.split(" ").length >= 6) seen.set(n, [...(seen.get(n) ?? []), t.path]); }
  for (const [, paths] of seen) if (paths.length >= 3) add("FILLER", "REFER", paths.join(","), `identical text repeated in ${paths.length} fields`);
  // T2 (359925f3 #2): references are read from the RAW payload by typed path, never from the prose list, so a
  // reference in a non-prose field (e.g. sourceRef) is still resolved. Absent required paths, unknown ids, wrong
  // kinds and wrong versions are refused.
  if (input.knownIds) for (const spec of input.referencePaths ?? []) {
    const { path: refPath, kind } = typeof spec === "string" ? { path: spec, kind: undefined } : spec;
    const raw = refPath.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), input.payload);
    if (raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0)) { add("REF_UNRESOLVED", "REJECT", `payload.${refPath}`, "required reference absent"); continue; }
    for (const [n, ref] of (Array.isArray(raw) ? raw : [raw]).entries()) {
      const at = Array.isArray(raw) ? `payload.${refPath}[${n}]` : `payload.${refPath}`;
      const id = typeof ref === "string" ? ref : ref && typeof ref === "object" ? (ref as { id?: unknown }).id : undefined;
      const version = ref && typeof ref === "object" ? (ref as { version?: unknown }).version : undefined;
      if (typeof id !== "string" || !input.knownIds.has(id)) { add("REF_UNRESOLVED", "REJECT", at, `unknown reference ${String(id)}`); continue; }
      const pin = input.knownIds instanceof Map ? input.knownIds.get(id) : undefined;
      if (pin && kind && pin.kind !== kind) add("REF_UNRESOLVED", "REJECT", at, `reference ${id} is ${pin.kind}, ${kind} required`);
      if (pin && version !== undefined && pin.version !== version) add("REF_UNRESOLVED", "REJECT", at, `reference ${id}@${String(version)} does not match ${pin.version}`);
    }
  }
  return findings;
}

/** REJECT dominates REFER; any finding blocks COMPLETE (T2: "Neither permits complete status"). */
export function completenessVerdict(findings: readonly CompletenessFinding[]): "PASS" | "REFER" | "REJECT" {
  if (findings.some((f) => f.result === "REJECT")) return "REJECT";
  return findings.length ? "REFER" : "PASS";
}

/**
 * Owner D4 (2026-12-14): "A resource referred for review cannot count as COMPLETE until its issue is resolved."
 * The ONLY bridge from findings to C3's CompletenessEvidence: COMPLETE requires a PASS verdict (no REJECT, no REFER).
 */
export function completenessEvidence(findings: readonly CompletenessFinding[]): { complete: boolean; codes: string[] } {
  return { complete: completenessVerdict(findings) === "PASS", codes: [...new Set(findings.map((f) => `${f.rule}:${f.result}`))] };
}

type Opt = { optionId: string; text: string };
type Item = { itemId: string; version: string; itemType: string; stimulus: { prompt: string; options: Opt[] } };
type Spec = { itemId: string; itemVersion: string; key: { kind: string; correctOptionId?: string };
  optionFeedback?: { optionId: string; text: string }[]; misconceptionSignals: { responsePattern: string; misconceptionId: string }[] };
type AssessmentPayload = { form?: { items?: { itemId: string; itemVersion: string }[] }; items?: Item[]; specs?: Spec[] };

/**
 * T2 C5 v1.0 common D checks for assessment resources (structure only; maths correctness is the blind solver's job):
 * - every form entry resolves to exactly one item, and every item appears on the form exactly once;
 * - every item has exactly one matching protected scoring contract (itemId + version);
 * - selected-response items: a solvable prompt, complete options with unique ids and distinguishable meanings, exactly one
 *   valid key that is one of the options, and for EVERY distractor a protected rationale and a misconception mapping;
 * - answer position: a uniform correct position across 3+ single-select items is REJECTED (all-last/all-first patterns);
 *   2 items sharing a position are REFERRED; a singleton gives no distribution evidence (reported, never a pass signal).
 */
export function checkAssessmentCompleteness(resourceId: string, payload: AssessmentPayload,
  /** Governed misconception ids for this order. When supplied, any other id is a fabricated authority claim (REJECT). */
  governedMisconceptionIds?: ReadonlySet<string>): CompletenessFinding[] {
  const findings: CompletenessFinding[] = [];
  const add = (rule: CompletenessRule, result: "REJECT" | "REFER", path: string, evidence: string) =>
    findings.push({ rule, result, resourceId, path, evidence: excerpt(evidence) });
  const items = payload.items ?? [], specs = payload.specs ?? [], formItems = payload.form?.items ?? [];
  if (!items.length) add("EMPTY_REQUIRED", "REJECT", "payload.items", "no assessment items");
  const keyOf = (id: string, v: string) => `${id}@${v}`;
  const itemKeys = items.map((i) => keyOf(i.itemId, i.version));
  // T2 (359925f3 #3): exact unique id/version sets and REVERSE coverage, so an orphan or duplicate scoring contract
  // cannot ride along with a complete-looking assessment.
  const dupes = (keys: string[]) => keys.filter((k, i) => keys.indexOf(k) !== i);
  for (const d of new Set(dupes(itemKeys))) add("ITEM_INCOMPLETE", "REJECT", "payload.items", `duplicate item ${d}`);
  const specKeys = specs.map((x) => keyOf(x.itemId, x.itemVersion));
  for (const d of new Set(dupes(specKeys))) add("SCORING_UNMATCHED", "REJECT", "payload.specs", `duplicate scoring contract ${d}`);
  for (const [n, k] of specKeys.entries()) if (!itemKeys.includes(k)) add("SCORING_UNMATCHED", "REJECT", `payload.specs[${n}]`, `orphan scoring contract ${k}`);
  for (const [n, f] of formItems.entries()) {
    const matches = itemKeys.filter((k) => k === keyOf(f.itemId, f.itemVersion)).length;
    if (matches !== 1) add("REF_UNRESOLVED", "REJECT", `payload.form.items[${n}]`, `${f.itemId}@${f.itemVersion} resolves to ${matches} items`);
  }
  for (const [n, item] of items.entries()) {
    const path = `payload.items[${n}]`, k = keyOf(item.itemId, item.version);
    if (formItems.filter((f) => keyOf(f.itemId, f.itemVersion) === k).length !== 1) add("REF_UNRESOLVED", "REJECT", path, `${k} not on the form exactly once`);
    const matching = specs.filter((s) => keyOf(s.itemId, s.itemVersion) === k);
    if (matching.length !== 1) { add("SCORING_UNMATCHED", "REJECT", path, `${k} has ${matching.length} scoring contracts`); continue; }
    const spec = matching[0];
    if (!item.stimulus?.prompt?.trim()) add("ITEM_INCOMPLETE", "REJECT", `${path}.stimulus.prompt`, "empty prompt");
    if (spec.key.kind !== "SINGLE_SELECT") continue;
    const options = item.stimulus.options ?? [];
    if (options.length < 2) { add("ITEM_INCOMPLETE", "REJECT", `${path}.stimulus.options`, `${options.length} options`); continue; }
    if (new Set(options.map((o) => o.optionId)).size !== options.length) add("ITEM_INCOMPLETE", "REJECT", `${path}.stimulus.options`, "duplicate option ids");
    if (new Set(options.map((o) => norm(o.text))).size !== options.length || options.some((o) => !norm(o.text)))
      add("ITEM_INCOMPLETE", "REJECT", `${path}.stimulus.options`, "options not distinguishable or empty");
    if (!options.some((o) => o.optionId === spec.key.correctOptionId)) { add("KEY_INVALID", "REJECT", `${path}.key`, "key is not one of the options"); continue; }
    // Owner 12-14: every incorrect option needs a MEANINGFUL protected diagnostic explanation. A governed misconception
    // mapping is optional and, when present, must be a real governed id; never invent one to satisfy this check.
    // Without one, the descriptive explanation stands alone and carries no academic authority.
    const distractors = options.filter((x) => x.optionId !== spec.key.correctOptionId);
    const explanations = distractors.map((o) => spec.optionFeedback?.find((f) => f.optionId === o.optionId)?.text ?? "");
    for (const [i, o] of distractors.entries()) {
      const dpath = `${path}.distractor:${o.optionId}`, text = explanations[i];
      if (!text.trim()) add("ITEM_INCOMPLETE", "REJECT", dpath, "distractor without protected diagnostic explanation");
      else if (BARE_VERDICT.test(text.trim()) || norm(text) === norm(o.text))
        add("ITEM_INCOMPLETE", "REJECT", dpath, "explanation is a bare verdict or repeats the option");
      else if (explanations.filter((t) => norm(t) === norm(text)).length > 1)
        add("FILLER", "REFER", dpath, "same explanation reused for different distractors");
      if (governedMisconceptionIds) for (const m of spec.misconceptionSignals.filter((x) => x.responsePattern === o.optionId))
        if (!governedMisconceptionIds.has(m.misconceptionId)) add("MISCONCEPTION_UNGOVERNED", "REJECT", dpath, "misconception id not in the governed set");
    }
  }
  const audit = auditAnswerPositions(answerPositions(payload));
  if (audit.status !== "NO_PATTERN" && audit.status !== "INSUFFICIENT_SAMPLE")
    add("POSITION_PATTERN", audit.status === "PATTERN" ? "REJECT" : "REFER", "payload.items", audit.detail);
  return findings;
}

const BARE_VERDICT = /^(?:incorrect|wrong|not correct|no|false|try again|this is (?:incorrect|wrong))[.!]?$/i;

export type AnswerPosition = { at: number; of: number };
/** Correct-option positions of single-select items in DELIVERY order (form order, else item order). */
export function answerPositions(payload: AssessmentPayload): AnswerPosition[] {
  const items = payload.items ?? [], specs = payload.specs ?? [];
  const ordered = payload.form?.items?.length
    ? payload.form.items.flatMap((f) => items.filter((i) => i.itemId === f.itemId && i.version === f.itemVersion))
    : items;
  return ordered.flatMap((item) => {
    const spec = specs.find((s) => s.itemId === item.itemId && s.itemVersion === item.version);
    if (spec?.key.kind !== "SINGLE_SELECT") return [];
    const at = item.stimulus.options.findIndex((o) => o.optionId === spec.key.correctOptionId);
    return at < 0 ? [] : [{ at, of: item.stimulus.options.length }];
  });
}

/**
 * Owner 12-14: uniform AND predictable correct-answer sequences are flagged, per assessment and across the package.
 * - all-last (every key is the final option) or a constant position: periodic with period 1;
 * - a repeating cycle (A B A B..., A B C A B C...): period p <= 3;
 * - a rotation (A B C D A..., D C B A...): each position = previous +/- d modulo that item's option count.
 * PATTERN (REJECT) once the sequence repeats its pattern beyond doubt (n >= 2p+1; rotations n >= k+2 for k options);
 * SUSPECT (REFER) at the first repetition (n >= 2p; rotations n = k+1). Fewer than 2 positions is INSUFFICIENT_SAMPLE: reported, and
 * never treated as evidence of pattern freedom.
 */
export function auditAnswerPositions(seq: readonly AnswerPosition[]): { status: "PATTERN" | "SUSPECT" | "NO_PATTERN" | "INSUFFICIENT_SAMPLE"; detail: string } {
  const n = seq.length;
  // T2 ruling (12-14, 359925f3 #4): a uniform multi-item or all-last pattern REJECTS from two items (AR1's quiz has
  // exactly two selected items); only a singleton is an insufficient sample. The factory controls positions (C8).
  if (n < 2) return { status: "INSUFFICIENT_SAMPLE", detail: `${n} single-select position(s)` };
  if (seq.every((p) => p.at === p.of - 1)) return { status: "PATTERN", detail: `every key is the last option (${n} items)` };
  for (let period = 1; period <= 3; period++) {
    if (n < 2 * period) break;
    if (seq.every((p, i) => i < period || p.at === seq[i - period].at))
      return { status: n >= 2 * period + 1 || period === 1 ? "PATTERN" : "SUSPECT", detail: `positions repeat with period ${period} (${n} items)` };
  }
  // A rotation is only evidence once it WRAPS past a full cycle: with k options, any k distinct positions in a row are
  // some rotation by chance (e.g. 0,2,1 of 3), so k+1 items are needed to SUSPECT and k+2 to call it a PATTERN.
  const k = Math.max(...seq.map((p) => p.of));
  for (const d of [1, -1]) {
    if (n >= k + 1 && seq.every((p, i) => i === 0 || p.at === (((seq[i - 1].at + d) % p.of) + p.of) % p.of))
      return { status: n >= k + 2 ? "PATTERN" : "SUSPECT", detail: `positions rotate by ${d} (${n} items)` };
  }
  return { status: "NO_PATTERN", detail: `${n} positions` };
}

/** Owner 12-14: answer-position integrity across the COMPLETE package, assessments concatenated in package order. */
export function checkPackageAnswerPositions(assessments: readonly { resourceId: string; payload: AssessmentPayload }[]): CompletenessFinding[] {
  const audit = auditAnswerPositions(assessments.flatMap((a) => answerPositions(a.payload)));
  if (audit.status === "NO_PATTERN" || audit.status === "INSUFFICIENT_SAMPLE") return [];
  return [{ rule: "POSITION_PATTERN", result: audit.status === "PATTERN" ? "REJECT" : "REFER", resourceId: "PACKAGE", path: "package.assessments", evidence: excerpt(audit.detail) }];
}

// ─── method evidence read from a scene's own quantities (T2 M1 REVISE 12-17) ─────────────────────────────────────────
const strings = (value: unknown): string[] => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
const sceneText = (s: LessonScene) => [s.title, s.content.body, ...(s.content.keyPoints ?? []),
  ...(s.interaction.steps ?? []).flatMap((x) => [x.label, x.description]), ...(s.interaction.items ?? []).map((i) => i.prompt ?? "")].map(plainMath).join("\n").replace(/\u2212/g, "-");
const frac = (a: number | string, b: number | string) => `${a}/${b}`;
const sameFraction = (x: string, y: string) => plainMath(x).trim() === plainMath(y).trim();
/** "There are 9 caps. 2 of them are green." -> total 9, selected 2 (the selected count is never the total sentence). */
function selectedOverTotal(text: string): { total: number; selected: number } | null {
  const total = /\bthere (?:are|is) (\d+)\b/i.exec(text) ?? /\btotal (?:is|of) (\d+)\b/i.exec(text);
  const selected = /(?<![\d/])(\d+) (?:of them )?(?:are|is) (?!the total\b|all\b)[a-z]/i.exec(text);
  return total && selected ? { total: Number(total[1]), selected: Number(selected[1]) } : null;
}
/** "Find 3/4 of 8" -> groups 4, take 3, total 8. */
function fractionOf(text: string): { total: number; groups: number; takeGroups: number } | null {
  const m = /(?<![\d/])(\d+)\s*\/\s*(\d+)\s+of\s+(\d+)/i.exec(text);
  return m ? { takeGroups: Number(m[1]), groups: Number(m[2]), total: Number(m[3]) } : null;
}
/**
 * A worked example shows the method when (CoS-INTERIM REVISE 12-18 on 7ded2a77):
 * - its own quantities verify the method (methodVerified),
 * - it SHOWS the method: D1 states the selected count and the total as counts and the fraction; D2 states the equal
 *   groups, the group size and the groups taken,
 * - and it states nothing competing: every result statement equals the verified result, every equation is true and the
 *   result is never called wrong (statesOnly).
 */
export function workedSceneShows(check: MethodCheck, s: LessonScene): boolean {
  // The learner sees the scene's worked-example block too: a false sum in it always counts against the scene, and it can supply a
  // missing piece only when it works on this scene's own total.
  const text = sceneText(s), block = blockText(s);
  if (!equations(block).every((e) => e.holds)) return false;
  const total = check === "SELECTED_OVER_TOTAL" ? selectedOverTotal(`${text}\n${block}`)?.total : fractionOf(`${text}\n${block}`)?.total;
  const sameProblem = total !== undefined && new RegExp(String.raw`(?<![\d/.])${total}(?![\d/])`).test(block);
  return textShows(check, text) || sameProblem && textShows(check, `${text}\n${block}`);
}
type WorkedBlock = { type: string; problem?: string; question?: string; steps?: { text: string; tex?: string }[] };
const blockText = (s: LessonScene) => ((s as { teaching?: { blocks?: WorkedBlock[] } }).teaching?.blocks ?? []).filter((b) => b.type === "WORKED_SOLUTION" || b.type === "STEP_REVEAL")
  .flatMap((b) => [b.problem ?? b.question ?? "", ...(b.steps ?? []).flatMap((step) => [step.text, step.tex ? `$${step.tex}$` : ""])]).filter(Boolean).map(plainMath).join("\n").replace(/\u2212/g, "-");
/** Which pieces of the method a worked scene does not show, in our own words, so that a second attempt knows what to add. */
function missingPieces(check: MethodCheck, s: LessonScene): string[] {
  const words = sceneText(s), text = `${words}\n${blockText(s)}`;
  if (check === "SELECTED_OVER_TOTAL") {
    const pic = selectedOverTotal(words);
    if (!pic) return [];
    return words.includes(frac(pic.selected, pic.total)) ? ["a true result with nothing against it"] : ["the fraction selected over total in digits"];
  }
  const pic = fractionOf(text);
  if (!pic) return [];
  if (pic.total % pic.groups !== 0) return ["a total that the groups divide exactly"];
  const { groups, size, take } = equalGroupsShown(text, pic);
  const missing = [...(groups ? [] : ["the words b equal groups"]), ...(size ? [] : ["total divided by groups and the number in each group"]), ...(take ? [] : ["the words take a groups"]), ...(resultStatements(text).length ? [] : ["so a over b of n is the result"])];
  return missing.length ? missing : ["a true result with nothing against it"];
}
function equalGroupsShown(text: string, pic: { total: number; groups: number; takeGroups: number }) {
  const size = pic.total / pic.groups;
  return { groups: new RegExp(String.raw`\b${pic.groups}\s+equal\s+groups\b`, "i").test(text),
    size: new RegExp(String.raw`(?:(?:=|\bequals?|\bis\s+equal\s+to)\s*${size}\b(?!\s*\/)|\beach\s+(?:equal\s+)?group\s+(?:has|gets|holds|contains|is)\s+${size}\b(?!\s*\/)|\bgroups?\s+of\s+${size}\b|\b${size}\s+(?:[a-z]+\s+)?in\s+each\b)`, "i").test(text),
    take: new RegExp(String.raw`\b(?:take|took|taking)\s+${pic.takeGroups}\b|\b${pic.takeGroups}\s+groups\b`, "i").test(text) };
}
function textShows(check: MethodCheck, text: string): boolean {
  if (check === "SELECTED_OVER_TOTAL") {
    const pic = selectedOverTotal(text);
    if (!pic || !methodVerified(check, pic, frac(pic.selected, pic.total))) return false;
    const result = frac(pic.selected, pic.total);
    return text.includes(result) && statesOnly(text, result, pic);
  }
  const pic = fractionOf(text);
  if (!pic || pic.total % pic.groups !== 0) return false;
  const size = pic.total / pic.groups, result = String(size * pic.takeGroups);
  if (!methodVerified(check, pic, result)) return false;
  return Object.values(equalGroupsShown(text, pic)).every(Boolean) && resultStatements(text).length > 0 && statesOnly(text, result, pic);
}
/** A guided response practises the method when an answerable item's expected option is the method's verified result. */
export function guidedSceneShows(check: MethodCheck, s: LessonScene): boolean {
  if (s.interaction.kind !== "SINGLE_CHOICE") return false;
  return (s.interaction.items ?? []).some((item) => {
    const expected = item.options.find((o) => o.id === item.formativeKey.expectedOptionId)?.text?.trim();
    if (!expected) return false;
    const text = plainMath(`${s.content.body}\n${item.prompt ?? ""}`);
    const pic = check === "SELECTED_OVER_TOTAL" ? selectedOverTotal(text) : fractionOf(text);
    // The practice's own statements must not compete with the verified result either (body, prompt, feedback).
    const said = [text, s.feedback?.onSuccess ?? ""].join("\n");
    return !!pic && methodVerified(check, pic as never, expected) && statesOnly(said, plainMath(expected), pic)
      && keylessFeedbackSupportsRetry(item.options, item.formativeKey.expectedOptionId, plainMath(expected));
  });
}
const AFFIRMS = /^\W*(?:yes|correct|right|well done|great|good job|excellent|that'?s it)\b/i;
/**
 * T2 M1 ruling 12-18: on the keyless learner path the feedback a learner sees after a choice is THAT option's own
 * feedback (released by the server), so the scene supports a real retry only when every wrong option carries a
 * specific correction (non-empty, not the success text, never affirming the wrong choice) and the expected option
 * carries real success feedback stating nothing competing. Hints and onStruggle never substitute for either.
 */
function keylessFeedbackSupportsRetry(options: readonly { id: string; feedback?: string }[], expectedOptionId: string, expected: string): boolean {
  const success = options.find((o) => o.id === expectedOptionId)?.feedback?.trim() ?? "";
  if (!success || !statesOnly(success, expected)) return false;
  return options.filter((o) => o.id !== expectedOptionId).every((o) => {
    const correction = o.feedback?.trim() ?? "";
    return correction.length > 0 && correction !== success && !AFFIRMS.test(correction);
  });
}

/** Structural lesson scene read by the C5 lesson checks (exported for typed fixtures). */
export type LessonScene = {
  id: string; purpose: string; title: string; learnerAction: string;
  content: { body: string; keyPoints?: string[] };
  interaction: { kind: string; steps?: { id?: string; label: string; description: string }[];
    items?: { id?: string; prompt?: string; options: { id: string; text: string; feedback: string }[]; formativeKey: { expectedOptionId: string } }[];
    prompts?: { id?: string; prompt: string; minLength?: number }[]; assessmentRequestId?: string };
  hints: string[]; feedback?: { onSuccess: string; onStruggle: string };
  pedagogy?: { representation: string };
};
type LessonCandidate = { scenes: LessonScene[] };

const RETRIEVAL = new Set(["ACTIVATE_PRIOR_KNOWLEDGE", "CHECK_UNDERSTANDING", "REVIEW"]);
const TEACH = new Set(["MODEL_WORKED_EXAMPLE", "EXPLAIN_CONCEPT"]);

const METHOD_SCENES: Record<MethodCheck, { worked: string; guided: string }> = {
  SELECTED_OVER_TOTAL: {
    worked: 'say the counts as "There are <total> <things>. <selected> of them are <word>.", then write the fraction selected/total',
    guided: 'say the counts the same way; the expected option is only the fraction selected/total' },
  EQUAL_GROUPS: {
    worked: 'say "Find a/b of N", "b equal groups", N ÷ b = the number in each group, "take a groups", and "So a/b of N is <result>"',
    guided: 'say "a/b of N", where b divides N exactly; the expected option is only the resulting number' },
};
/** What checkLessonCompleteness requires, in words, for the lesson author's brief: a lesson that fails it is paid for and unusable. */
export function lessonRequirementRules(req: LessonRequirements): string[] {
  return [
    "Scene purposes appear in this order: a retrieval scene (ACTIVATE_PRIOR_KNOWLEDGE, CHECK_UNDERSTANDING or REVIEW), explicit teaching (MODEL_WORKED_EXAMPLE or EXPLAIN_CONCEPT), GUIDED_PRACTICE, INDEPENDENT_PRACTICE, a closing REVIEW or REFLECT, and last the ASSESSMENT_HANDOFF scene.",
    `At least ${req.minWorkedExamples} different MODEL_WORKED_EXAMPLE scenes. Each has its numbers in content.body and at least two ordered steps in content.keyPoints or in a DIAGRAM_REVEAL interaction. Never state an untrue equation or a second result.`,
    `Before the first GUIDED_PRACTICE scene, the text uses each of these terms: ${req.requiredTerms.join(", ")}.`,
    "In TeX, use plain commands such as \\frac{3}{4}, \\times and \\div. Never use \\boxed, \\color or \\ast: the page cannot show them. Write a number that stands alone without dollar signs. Write each equation in its own sentence or on its own line. In worked examples, guided practice and their feedback, use the word \"so\" only in the last sentence, to state the final answer. State every step without \"so\", for example: There are 2 oranges in each group.",
    "pedagogy.representation first appears as CONCRETE, then PICTORIAL, then ABSTRACT; all three appear.",
    `At least ${req.minGuidedAttempts} GUIDED_PRACTICE scenes with a SINGLE_CHOICE interaction. Each has a hint or feedback.onStruggle. The right option's feedback says why it is right. Every wrong option's feedback corrects that exact error and never starts with praise or is only "Wrong" or "Try again".`,
    ...(req.methods ?? []).flatMap((m) => [
      `Method ${m.methodId}, worked examples (at least ${m.minWorkedExamples}): ${METHOD_SCENES[m.check].worked}.`,
      `Method ${m.methodId}, guided practice (at least ${m.minGuidedAttempts}): ${METHOD_SCENES[m.check].guided}.`]),
  ];
}
/** A lesson finding as a closed code for the writer's second attempt: our own wording and the scene's position, never lesson text. */
export function lessonFindingCode(finding: CompletenessFinding): string {
  const own = finding.evidence.startsWith("mathematics the page cannot show") ? "mathematics the page cannot show" : finding.evidence;
  const scene = /scenes\[(\d+)\]/.exec(finding.path)?.[1];
  return `lesson_${own.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 70).replace(/_+$/, "")}@scenes${scene === undefined ? "" : `.${scene}`}`;
}
/**
 * T2 C5 v1.0 LESSON (D) checks, against AR1's five ordered phases (requirements.phases). Structural only; whether an
 * example is really D1 or D2, and whether a definition is correct, belong to the AI panel (P) and the human (H).
 * - phase sequence: retrieval -> explicit teaching -> guided practice -> independent work -> quiz handoff, in order;
 * - at least `minWorkedExamples` DISTINCT written worked examples, each with data (quantities) and ordered steps;
 * - every `requiredTerms` entry is taught (appears) before guided practice starts;
 * - representations move concrete -> pictorial -> abstract (each present, first occurrences in that order);
 * - at least `minGuidedAttempts` guided-practice scenes with an answerable interaction, response-specific feedback on
 *   every wrong option, and a retry path (a hint or an on-struggle response);
 * - a closing summary (REVIEW or REFLECT) after the last practice scene.
 */
export function checkLessonCompleteness(resourceId: string, lesson: LessonCandidate, req: LessonRequirements): CompletenessFinding[] {
  const findings: CompletenessFinding[] = [];
  const add = (rule: CompletenessRule, result: "REJECT" | "REFER", path: string, evidence: string) =>
    findings.push({ rule, result, resourceId, path, evidence: excerpt(evidence) });
  const scenes = lesson.scenes ?? [];
  const first = (pred: (s: LessonScene) => boolean) => scenes.findIndex(pred);
  const last = (pred: (s: LessonScene) => boolean) => scenes.map(pred).lastIndexOf(true);
  const phases: [string, number][] = [
    ["retrieval", first((s) => RETRIEVAL.has(s.purpose))],
    ["explicit-teaching", first((s) => TEACH.has(s.purpose))],
    ["guided-practice", first((s) => s.purpose === "GUIDED_PRACTICE")],
    ["independent-work", first((s) => s.purpose === "INDEPENDENT_PRACTICE")],
    ["quiz-handoff", last((s) => s.interaction.kind === "ASSESSMENT_HANDOFF" || s.purpose === "ASSESS_MASTERY")],
  ];
  for (const [name, at] of phases) if (at < 0) add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", `phase missing: ${name}`);
  const present = phases.filter(([, at]) => at >= 0);
  for (let i = 1; i < present.length; i++) if (present[i][1] <= present[i - 1][1])
    add("SEQUENCE_INVALID", "REJECT", "payload.candidate.scenes", `${present[i][0]} does not follow ${present[i - 1][0]}`);

  scenes.forEach((s, i) => { for (const command of new Set(strings(s).flatMap(unreadMath))) add("ITEM_INCOMPLETE", "REJECT", `payload.candidate.scenes[${i}]`, `mathematics the page cannot show: ${command}`); });
  const worked = scenes.map((s, i) => ({ s, i })).filter(({ s }) => s.purpose === "MODEL_WORKED_EXAMPLE");
  if (new Set(worked.map(({ s }) => norm(s.content.body))).size < req.minWorkedExamples)
    add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", `${new Set(worked.map(({ s }) => norm(s.content.body))).size} distinct worked examples, ${req.minWorkedExamples} required`);
  for (const { s, i } of worked) {
    const path = `payload.candidate.scenes[${i}]`;
    const steps = (s.interaction.kind === "DIAGRAM_REVEAL" ? s.interaction.steps?.length ?? 0 : 0) || (s.content.keyPoints?.length ?? 0);
    if (!/\d/.test(s.content.body)) add("ITEM_INCOMPLETE", "REJECT", path, "worked example without data (no quantities)");
    if (steps < 2) add("ITEM_INCOMPLETE", "REJECT", path, "worked example without ordered steps");
  }

  const guidedAt = phases[2][1] < 0 ? scenes.length : phases[2][1];
  const taught = scenes.slice(0, guidedAt).map((s) => norm([s.title, s.content.body, ...(s.content.keyPoints ?? []), ...(s.interaction.steps ?? []).flatMap((x) => [x.label, x.description])].join(" "))).join(" ");
  for (const term of req.requiredTerms) if (!new RegExp(`\\b${norm(term).replace(/ /g, "\\s+")}\\b`).test(taught))
    add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", `term not taught before guided practice: ${term}`);

  const rep = (r: string) => first((s) => s.pedagogy?.representation === r);
  const [c, p, a] = [rep("CONCRETE"), rep("PICTORIAL"), rep("ABSTRACT")];
  if (c < 0 || p < 0 || a < 0) add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", "concrete, pictorial and abstract representations are all required");
  else if (!(c < p && p < a)) add("SEQUENCE_INVALID", "REJECT", "payload.candidate.scenes", "representations do not move concrete -> pictorial -> abstract");

  const guided = scenes.map((s, i) => ({ s, i })).filter(({ s }) => s.purpose === "GUIDED_PRACTICE");
  const answerable = guided.filter(({ s }) => s.interaction.kind === "SINGLE_CHOICE" || s.interaction.kind === "FREE_RESPONSE");
  if (answerable.length < req.minGuidedAttempts) add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", `${answerable.length} answerable guided attempts, ${req.minGuidedAttempts} required`);
  for (const { s, i } of answerable) {
    const path = `payload.candidate.scenes[${i}]`;
    if (!s.hints.length && !s.feedback?.onStruggle?.trim()) add("ITEM_INCOMPLETE", "REJECT", path, "guided attempt without a retry path");
    for (const item of s.interaction.items ?? []) {
      const right = item.options.find((o) => o.id === item.formativeKey.expectedOptionId);
      for (const o of item.options.filter((x) => x.id !== item.formativeKey.expectedOptionId))
        if (!o.feedback.trim() || BARE_VERDICT.test(o.feedback.trim()) || (right && norm(o.feedback) === norm(right.feedback)))
          add("ITEM_INCOMPLETE", "REJECT", `${path}.option:${o.id}`, "wrong option without response-specific correction");
    }
  }
  // T2 M1 REVISE (12-17): each method needs its own verified worked model and guided response. A scene counts for a
  // method only when its own quantities verify that method (methodVerified), never by its id, title or label, so a
  // relabelled copy of the other method's example counts for the method its arithmetic shows.
  // T2: "a guided response with corrective feedback AND retry": every wrong option carries its own correction (not a
  // bare verdict, not the right option's text) AND the scene has a retry path (a hint or an on-struggle response).
  const corrective = (s: LessonScene) => (s.interaction.items ?? []).length > 0 && (s.interaction.items ?? []).every((item) => {
    const right = item.options.find((o) => o.id === item.formativeKey.expectedOptionId);
    return item.options.filter((o) => o.id !== item.formativeKey.expectedOptionId)
      .every((o) => o.feedback.trim() && !BARE_VERDICT.test(o.feedback.trim()) && !(right && norm(o.feedback) === norm(right.feedback)));
  });
  const qualifying = answerable.filter(({ s }) => (s.hints.length > 0 || !!s.feedback?.onStruggle?.trim()) && corrective(s));
  const guidedKey = (s: LessonScene) => norm([s.content.body, ...(s.interaction.items ?? []).map((i) => i.prompt ?? "")].join(" "));
  for (const m of req.methods ?? []) {
    const models = new Set(worked.filter(({ s }) => workedSceneShows(m.check, s)).map(({ s }) => norm(s.content.body))).size;
    // Distinct like the models: the same practice twice is one response.
    const responses = new Set(qualifying.filter(({ s }) => guidedSceneShows(m.check, s)).map(({ s }) => guidedKey(s))).size;
    if (models < m.minWorkedExamples)
      add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", `method ${m.methodId}: ${models} verified worked examples, ${m.minWorkedExamples} required`);
    if (models < m.minWorkedExamples) for (const { s, i } of worked) for (const piece of (req.methods ?? []).some((other) => workedSceneShows(other.check, s)) ? [] : missingPieces(m.check, s))
      add("ITEM_INCOMPLETE", "REJECT", `payload.candidate.scenes[${i}]`, `method ${m.methodId}: add ${piece}`);
    if (responses < m.minGuidedAttempts)
      add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", `method ${m.methodId}: ${responses} verified guided responses with feedback and retry, ${m.minGuidedAttempts} required`);
  }
  const practiceEnd = Math.max(last((s) => s.purpose === "GUIDED_PRACTICE"), last((s) => s.purpose === "INDEPENDENT_PRACTICE"));
  if (!scenes.some((s, i) => i > practiceEnd && (s.purpose === "REVIEW" || s.purpose === "REFLECT")))
    add("EMPTY_REQUIRED", "REJECT", "payload.candidate.scenes", "no summary after practice");
  return findings;
}

/** Structural view of T1's AssembledTeacherGuide (lib/content-factory/v2/teacherGuide.ts @57f18d37): only the fields used here. */
type GuideScript = { kind: "SAY" | "TEACHER_DO" | "LEARNERS_DO"; text: string };
type GuidePhase = {
  sectionId: string; minutes: number; script: GuideScript[];
  demonstrations: { exampleId: string; materials: string[]; steps: string[]; learnersShouldNotice: string; verifiedSolution: { working: string; result: string }; modelExplanation?: string }[];
  questions: { ask: string; acceptableResponses: string[]; likelyError: string; correction: string }[];
  /** likelyResponse, trigger and recheck.expectedResponse are private scoring references (read, never said aloud). */
  errors?: { likelyResponse: string; trigger: string; correction: string; recheck: { ask: string; expectedResponse: string } }[];
};
type GuideView = {
  phases: GuidePhase[];
};

const numbersIn = (s: string): string[] => plainMath(s).match(/\d+(?:\/\d+)?/g) ?? []; // explicit return type: full-repo lib typings made the union's includes() take never

/**
 * C5 TEACHER_GUIDE content checks, layered on T1's assembler (teacherGuide.ts @78410f90), which already refuses
 * structurally: objective-set mismatch, < 2 distinct explicit demonstrations, missing D5 model explanation, guided
 * practice without the governed reversal and a second error, unlisted demonstration materials, protected text,
 * minutes, closure and the seven tasks. Not duplicated here. This adds meaning-level checks:
 * - every verified solution's result follows from its shown working (REJECT);
 * - independent and assessment phases carry no teaching demonstrations, so no solution coaching (REJECT);
 * - guided practice offers an alternative explanation, not one correction for every question (REFER);
 * - a demonstration must not reuse a live task's quantities (REFER; T2 "keep demonstration answers distinct");
 * - independent and assessment phases: no coaching in spoken script, questions or corrections, including each likely
 *   error's correction and recheck question (REFER, T2 #3; Atlas 12-20). Private scoring references are not checked.
 * Intervention linkage and method verification moved to T1's assembler (typed misconceptionId; methodVerified).
 * Whether teaching is correct, clear and age-appropriate remains the AI panel (P) and human (H) job.
 */
export function checkTeacherGuideCompleteness(resourceId: string, guide: GuideView, req: {
  explicitPhaseId: string; guidedPhaseId: string; noTeachingPhaseIds: readonly string[]; livePrompts: readonly string[];
}): CompletenessFinding[] {
  const findings: CompletenessFinding[] = [];
  const add = (rule: CompletenessRule, result: "REJECT" | "REFER", path: string, evidence: string) =>
    findings.push({ rule, result, resourceId, path, evidence: excerpt(evidence) });
  const phase = (id: string) => guide.phases.findIndex((p) => p.sectionId === id);

  const e = phase(req.explicitPhaseId);
  if (e < 0) add("EMPTY_REQUIRED", "REJECT", "guide.phases", `phase missing: ${req.explicitPhaseId}`);
  else {
    const demos = guide.phases[e].demonstrations;
    for (const [i, d] of demos.entries()) {
      const at = `guide.phases[${e}].demonstrations[${i}]`;
      const result = numbersIn(d.verifiedSolution.result);
      if (![...d.steps, d.verifiedSolution.working].every((line) => statesOnly(line, d.verifiedSolution.result)))
        add("ITEM_INCOMPLETE", "REJECT", at, "contradictory intermediate working");
      if (!result.length) add("ITEM_INCOMPLETE", "REJECT", at, "verified solution without a result value");
      else if (!result.every((n) => numbersIn(d.verifiedSolution.working).includes(n))) add("ITEM_INCOMPLETE", "REJECT", at, "result does not follow from the shown working");
    }
  }

  const g = phase(req.guidedPhaseId);
  if (g < 0) add("EMPTY_REQUIRED", "REJECT", "guide.phases", `phase missing: ${req.guidedPhaseId}`);
  else {
    const p = guide.phases[g];
    if (p.questions.length > 1 && p.questions.every((q) => norm(q.correction) === norm(p.questions[0].correction)))
      add("FILLER", "REFER", `guide.phases[${g}].questions`, "the same correction is used for every question (no alternative explanation)");
  }

  // T2 54de03eb #3: in independent and assessment phases, spoken script, questions and corrections must not coach the
  // method or a worked quantity. Language checks are uncertain, so they REFER to academic review (never auto-pass).
  // T2 12-21: the denominator rule in everyday words is the rule too. Asking about a number, or naming equal parts, is not.
  const COACHING = /\b(numerator|denominator|equal groups?|selected(?: number| count)? (?:above|over)|over the total|(?:top|bottom) number (?:counts|tells|shows|means|names|says|is|goes))\b|\d+\s*\/\s*\d+|[÷×=]/i;
  const coaches = (text: string) => COACHING.test(plainMath(text));
  for (const id of req.noTeachingPhaseIds) {
    const i = phase(id);
    if (i < 0) continue;
    const p = guide.phases[i];
    if (p.demonstrations.length) add("SEQUENCE_INVALID", "REJECT", `guide.phases[${i}].demonstrations`, `teaching demonstration inside ${id}`);
    p.script.forEach((l, j) => { if (coaches(l.text)) add("SEQUENCE_INVALID", "REFER", `guide.phases[${i}].script[${j}]`, `possible solution coaching in ${id}`); });
    p.questions.forEach((q, j) => { if (coaches(`${q.ask} ${q.correction}`)) add("SEQUENCE_INVALID", "REFER", `guide.phases[${i}].questions[${j}]`, `possible solution coaching in ${id}: ${q.ask}`); });
    // Atlas 12-20 on e9ad9c01: the rendered "Correct it:" and "Recheck:" are instructions the teacher gives aloud.
    (p.errors ?? []).forEach((err, j) => {
      if (coaches(err.correction)) add("SEQUENCE_INVALID", "REFER", `guide.phases[${i}].errors[${j}].correction`, `possible solution coaching in ${id}: ${err.correction}`);
      if (coaches(err.recheck.ask)) add("SEQUENCE_INVALID", "REFER", `guide.phases[${i}].errors[${j}].recheck.ask`, `possible solution coaching in ${id}: ${err.recheck.ask}`);
    });
  }

  guide.phases.forEach((p, i) => p.demonstrations.forEach((d, j) => {
    const used = numbersIn([...d.steps, d.verifiedSolution.working].join(" "));
    for (const prompt of req.livePrompts) {
      const nums = numbersIn(prompt);
      if (nums.length >= 2 && nums.every((n) => used.includes(n)))
        add("FILLER", "REFER", `guide.phases[${i}].demonstrations[${j}]`, "demonstration may reuse a live task's quantities");
    }
  }));

  return findings;
}

/** A live assessment item as the independence check needs it: its learner text and its keyed answer(s). */
export type LiveItem = { itemId: string; text: string; answers: readonly string[] };
const answerTokens = (answers: readonly string[]) => answers.flatMap(numbersIn);

/**
 * C5 example independence (CoS 12-14, found on the AR1 reference lesson and guide): no teaching example, guided question,
 * recheck or demonstration may DISCLOSE a live assessment item, meaning it contains that item's keyed answer together
 * with the item's own quantities, or the same fraction answer (e.g. a lesson worked example "3/4 of 12 = 9" against the quiz item
 * "Find 3/4 of 12 rulers"). Teaching the exact item compromises the evidence the item is meant to collect, and for
 * protected items it exposes the answer. REJECT. Units are the smallest self-contained examples the caller extracts.
 */
export function checkExampleIndependence(resourceId: string, units: readonly { path: string; text: string }[], live: readonly LiveItem[]): CompletenessFinding[] {
  const findings: CompletenessFinding[] = [];
  for (const u of units) {
    const used = new Set(numbersIn(u.text));
    for (const item of live) {
      const answers = answerTokens(item.answers).filter((a) => used.has(a));
      if (!answers.length) continue;
      // A fraction answer is specific: producing the same fraction rehearses the item. A whole-number answer discloses
      // the item only together with ALL of the item's own quantities (3/4 of 12 = 9), never by a shared small number.
      const quantities = numbersIn(item.text).filter((q) => !answers.includes(q));
      if (answers.some((a) => a.includes("/")) || (quantities.length > 0 && quantities.every((q) => used.has(q))))
        findings.push({ rule: "FILLER", result: "REJECT", resourceId, path: u.path, evidence: excerpt(`example discloses live item ${item.itemId} (answer ${answers.join(",")})`) });
    }
  }
  return findings;
}

/** Example units of an assembled teacher guide: each script line, demonstration, question, error and recheck. */
export function teacherGuideExampleUnits(guide: { phases: { sectionId: string; script: { text: string }[];
  demonstrations: { steps: string[]; verifiedSolution: { working: string; result: string } }[];
  questions: { ask: string; acceptableResponses: string[] }[];
  errors: { likelyResponse: string; recheck: { ask: string; expectedResponse: string } }[] }[];
  appendix: { intervention: { recheck: { ask: string; expectedResponse: string } }[] } }) {
  const units: { path: string; text: string }[] = [];
  guide.phases.forEach((p, i) => {
    const at = `guide.phases[${i}]`;
    p.script.forEach((l, j) => units.push({ path: `${at}.script[${j}]`, text: l.text }));
    p.demonstrations.forEach((d, j) => units.push({ path: `${at}.demonstrations[${j}]`, text: [...d.steps, d.verifiedSolution.working, d.verifiedSolution.result].join(" ") }));
    p.questions.forEach((q, j) => units.push({ path: `${at}.questions[${j}]`, text: [q.ask, ...q.acceptableResponses].join(" ") }));
    p.errors.forEach((e, j) => units.push({ path: `${at}.errors[${j}].recheck`, text: `${e.recheck.ask} ${e.recheck.expectedResponse}` }));
  });
  guide.appendix.intervention.forEach((iv, j) => units.push({ path: `guide.appendix.intervention[${j}].recheck`, text: `${iv.recheck.ask} ${iv.recheck.expectedResponse}` }));
  return units;
}

/** Example units of a lesson: one per scene (all learner-visible strings of the scene). */
export function lessonExampleUnits(scenes: readonly Record<string, unknown>[]) {
  const strings = (v: unknown): string[] => typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];
  return scenes.map((s, i) => ({ path: `scenes[${i}]`, text: strings(s).join(" ") }));
}
