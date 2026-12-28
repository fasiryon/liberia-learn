/**
 * Outbound audit for the C2/C2b inventory (Atlas REVISE 78410f90 (a)-(c)). Test-only, $0.
 * (a) requestDigest: digest over the EXACT structured request the transport receives (ordered messages with roles, model
 *     override, prompt key/version/hash, recipient route, settings), computed as the gate computes a receipt requestHash.
 * (b) typed field exclusion: Assessment V2 protected field names (mirrors LEAK_FIELD_PATTERN in
 *     lib/assessment/v2/projection.ts) at any depth, and short-answer association: a keyed item's answer (any length) in a
 *     non-learner-visible field of the object that carries that itemId. formativeKey is reported as its own data class.
 * (c) every check has an independent negative control in the inventory test.
 */
import { digest } from "@/lib/content-factory/v2/blueprint";

/** Mirrors projection.ts LEAK_FIELD_PATTERN (keep in step; the inventory test asserts the mirror is complete). */
export const PROTECTED_FIELD_NAMES = ["correctIndex", "correctOptionId", "correctOptionIds", "correctOrder", "acceptedAnswers", "answerKey", "scoringGuide",
  "rubric", "explanation", "moderationNotes", "misconceptionSignals", "optionFeedback", "modelAnswer", "isCorrect", "correctAnswer", "absoluteTolerance", "pairs"] as const;
/** Learner-visible subtrees: values there are shown to learners anyway and never count as an association. */
const VISIBLE = new Set(["stimulus", "options", "prompt", "stem", "instructions"]);

export const requestDigest = (request: unknown) => digest("factory-model-request/1", request);

export type ShortAnswer = { itemId: string; answers: string[] };
/** Short answers per keyed item, from the protected specs (any length: "3", "b", "2/8"). */
export function shortAnswersOf(specs: readonly { itemId: string; key: Record<string, any> }[]): ShortAnswer[] {
  return specs.map((s) => {
    const k = s.key;
    const answers = k.kind === "SINGLE_SELECT" ? [k.correctOptionId] : k.kind === "MULTI_SELECT" ? k.correctOptionIds
      : k.kind === "NUMERIC" ? [String(k.key.value)] : k.kind === "SHORT_CONSTRUCTED" ? k.acceptedAnswers : k.kind === "ORDERING" ? [k.correctOrder.join(",")] : [];
    return { itemId: s.itemId, answers: (answers as unknown[]).map((a) => String(a).trim()).filter(Boolean) };
  }).filter((a) => a.answers.length);
}

/** formativeKeys: lesson `formativeKey` objects. lessonFormativeFeedback: the lesson's option/misconception `feedback`
 * and `correction` text (teaching content the guide reuses; may imply the formative answer; reported, not refused). */
export type AuditFindings = { typedFields: string[]; associations: string[]; formativeKeys: number; lessonFormativeFeedback: number };
/** Walks a parsed brief. Typed protected fields and itemId/answer associations outside learner-visible subtrees. */
export function auditBrief(brief: unknown, shortAnswers: readonly ShortAnswer[]): AuditFindings {
  const typedFields: string[] = [], associations: string[] = [];
  let formativeKeys = 0, lessonFormativeFeedback = 0;
  const byItem = new Map(shortAnswers.map((s) => [s.itemId, s.answers]));
  const leaves = (v: unknown, out: string[]): void => {
    if (v === null || v === undefined) return;
    if (Array.isArray(v)) { v.forEach((x) => leaves(x, out)); return; }
    if (typeof v === "object") { for (const [k, x] of Object.entries(v as object)) if (!VISIBLE.has(k)) leaves(x, out); return; }
    out.push(String(v).trim());
  };
  // Assessment V2 feedbackPolicy.{explanation,correctAnswer} are release-TIMING enums (parse.ts), never answer content.
  const POLICY_ENUM = /^(NEVER|AFTER_[A-Z_]+|NONE|ON_REQUEST)$/;
  const walk = (v: unknown, path: string, schemaDeclarations = false): void => {
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    // A JSON Schema `properties` map declares field NAMES (the contract an author writes to), not data values.
    if (schemaDeclarations) { for (const [k, x] of Object.entries(o)) walk(x, `${path}.${k}`); return; }
    for (const k of Object.keys(o)) {
      const policyTiming = path.endsWith(".feedbackPolicy") && typeof o[k] === "string" && POLICY_ENUM.test(o[k] as string);
      if ((PROTECTED_FIELD_NAMES as readonly string[]).includes(k) && !policyTiming) typedFields.push(`${path}.${k}`);
      if (k === "formativeKey") formativeKeys++;
      if ((k === "feedback" || k === "correction") && typeof o[k] === "string") lessonFormativeFeedback++;
    }
    const answers = typeof o.itemId === "string" ? byItem.get(o.itemId) : undefined;
    if (answers) {
      const values: string[] = [];
      for (const [k, x] of Object.entries(o)) if (k !== "itemId" && !VISIBLE.has(k)) leaves(x, values);
      if (answers.some((a) => values.includes(a))) associations.push(`${path}:${o.itemId}`);
    }
    const isSchema = o.type === "object" || "$schema" in o;
    for (const [k, x] of Object.entries(o)) walk(x, `${path}.${k}`, isSchema && k === "properties");
  };
  walk(brief, "$");
  return { typedFields, associations, formativeKeys, lessonFormativeFeedback };
}

/** Every top-level JSON object embedded in a prompt body (string-aware brace matching); unparseable segments are skipped. */
export function jsonBlocks(body: string): unknown[] { return jsonSpans(body).map((s) => s.value); }
function jsonSpans(body: string): { start: number; end: number; value: unknown }[] {
  const out: { start: number; end: number; value: unknown }[] = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (inString) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === '"') inString = false; continue; }
    if (c === '"' && depth > 0) { inString = true; continue; }
    if (c === "{") { if (depth === 0) start = i; depth++; }
    else if (c === "}" && depth > 0 && --depth === 0) { try { out.push({ start, end: i + 1, value: JSON.parse(body.slice(start, i + 1)) }); } catch { /* prose braces */ } }
  }
  return out;
}
/** Whole-body audit: every embedded JSON object, plus a typed-field regex over the raw text (catches unparseable JSON). */
export function auditBody(body: string, shortAnswers: readonly ShortAnswer[]): AuditFindings {
  const spans = jsonSpans(body);
  const all = spans.map((b) => auditBrief(b.value, shortAnswers));
  // Raw scan only over text OUTSIDE parsed JSON (parsed JSON is audited structurally, schema declarations excluded).
  let outside = body;
  for (const sp of [...spans].reverse()) outside = outside.slice(0, sp.start) + " ".repeat(sp.end - sp.start) + outside.slice(sp.end);
  const raw = new RegExp(`"(${PROTECTED_FIELD_NAMES.join("|")})"\\s*:`, "g");
  const rawHits = [...outside.matchAll(raw)].map((m) => `raw.${m[1]}`);
  return { typedFields: [...new Set([...all.flatMap((f) => f.typedFields), ...rawHits])],
    associations: all.flatMap((f) => f.associations), formativeKeys: all.reduce((n, f) => n + f.formativeKeys, 0),
    lessonFormativeFeedback: all.reduce((n, f) => n + f.lessonFormativeFeedback, 0) };
}
