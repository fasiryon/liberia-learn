/**
 * Deterministic protected-document derivation (T2 AR1 v11 dependency ruling 12-14 §1; T1 owner of the derivation, CoS
 * owns the C6 trusted assembly record that binds these section records into the manifest).
 *
 * For every assessed item in the package, the ANSWER_KEY (keyed / human-scored short answer / unscored optional
 * extension) or RUBRIC (analytic rubric) document gets exactly one section, headed by the itemId:
 *   - AUTHORED: the model-authored section, kept only if it agrees with the canonical item + protected scoring spec
 *     (every canonical answer fact present; any explicit "answer:" claim contains it). A conflict REFUSES the whole
 *     derivation: never guessed, never silently repaired.
 *   - DERIVED: rendered here from the exact validated item and spec when the author did not (or could not, by its
 *     approved inputs) supply the entry.
 * No new outbound payload: this runs locally on artifacts already produced. Target documents are chosen by key kind and
 * the blueprint's planned protected resources, independent of model recipient permissions (dependsOn). Documents stay
 * REVIEWER_ONLY. Section records carry hashes and digests only; no protected text leaves in a receipt.
 */
import type { AssessmentItemV2, ProtectedScoringSpec } from "@/lib/assessment/v2/types";
import { hashItem, hashScoringSpec } from "@/lib/assessment/v2/hash";
import type { UnitBlueprint } from "./blueprint";
import type { DocumentCandidate, FactoryArtifact } from "./types";
import { buildAssemblyRecord, itemBinding, sectionDigest as assemblySectionDigest, type AssemblyRecord, type AssemblySection } from "./assemblyRecord";
import { artifactHash } from "./quality";
import { digitsForWords, normalise, sentencesOf } from "./statements";

export const PROTECTED_DERIVATION_VERSION = "factory-protected-derivation/1.0.0";
export type ProtectedDocumentKind = "ANSWER_KEY" | "RUBRIC";
export type ItemScoring = "KEYED" | "ANALYTIC_RUBRIC" | "NOT_SCORED";
export type SectionProvenance = "DERIVED" | "AUTHORED";

/** One protected section, as the C6 trusted assembly record binds it (interface agreed with CoS 12-14). */
export type ProtectedSectionRecord = Readonly<{
  sectionId: string;            // `${documentId}#${itemId}`
  documentId: string;
  documentKind: ProtectedDocumentKind;
  source: Readonly<{ resourceId: string; version: string; hash: string }>;
  itemId: string;
  itemVersion: string;
  itemHash: string;
  specHash: string;
  scoring: ItemScoring;
  /** sha256 over the canonical bytes of the section ({heading, text}) as placed in the document. */
  sectionDigest: string;
  provenance: SectionProvenance;
  executionId: string;
}>;
export type ProtectedDerivationResult = Readonly<{
  version: typeof PROTECTED_DERIVATION_VERSION;
  status: "ASSEMBLED" | "REFUSED";
  /** The assembled documents (authored front matter, then one section per item in package order). Empty when REFUSED. */
  documents: Readonly<Record<string, DocumentCandidate>>;
  records: readonly ProtectedSectionRecord[];
  codes: readonly string[];
}>;

/** One section digest for the whole factory: the C6 assembly record's. */
export const sectionDigest = assemblySectionDigest;

// ─── canonical rendering ──────────────────────────────────────────────────────────────────────────────────────────
const quote = (s: string) => `"${s}"`;
const optionText = (item: AssessmentItemV2, id: string, list: "options" | "orderingElements" | "matchingLeft" | "matchingRight" = "options") =>
  item.stimulus[list].find((o) => o.optionId === id)?.text ?? null;
const pts = (n: number) => `${n} point${n === 1 ? "" : "s"}`;

/** The canonical facts an entry must state (used for derivation AND for validating authored entries). */
export function canonicalFacts(item: AssessmentItemV2, spec: ProtectedScoringSpec): string[][] {
  // Each inner list is one fact; a fact is stated if ANY of its alternatives appears (e.g. option id or option text).
  const k = spec.key;
  const option = (id: string, list?: "options" | "orderingElements" | "matchingLeft" | "matchingRight") => [id, ...(optionText(item, id, list) ? [optionText(item, id, list)!] : [])];
  switch (k.kind) {
    case "SINGLE_SELECT": return [option(k.correctOptionId)];
    case "MULTI_SELECT": return k.correctOptionIds.map((id) => option(id));
    case "NUMERIC": return [[String(k.key.value)]];
    case "ORDERING": return k.correctOrder.map((id) => option(id, "orderingElements"));
    case "MATCHING": return k.pairs.flatMap((p) => [option(p.leftId, "matchingLeft"), option(p.rightId, "matchingRight")]);
    case "SHORT_CONSTRUCTED": return [[...k.acceptedAnswers]];
    case "RUBRIC": return k.rubric.criteria.map((c) => [c.title, c.criterionId]);
  }
}

export function renderCanonicalEntry(item: AssessmentItemV2, spec: ProtectedScoringSpec, scoring: ItemScoring): { heading: string; text: string } {
  const k = spec.key;
  const lines: string[] = [`Item ${item.itemId} (version ${item.version}). Question: ${item.stimulus.prompt}`];
  if (scoring === "NOT_SCORED") lines.push("Optional enrichment: NOT SCORED. The solution below is for teacher reference only.");
  else lines.push(`Maximum: ${pts(spec.maxPoints)}.`);
  const named = (id: string, list?: "options" | "orderingElements" | "matchingLeft" | "matchingRight") => { const t = optionText(item, id, list); return t ? `${id} (${quote(t)})` : id; };
  switch (k.kind) {
    case "SINGLE_SELECT": lines.push(`Correct answer: ${named(k.correctOptionId)}.`); break;
    case "MULTI_SELECT": lines.push(`Correct answers: ${k.correctOptionIds.map((id) => named(id)).join("; ")}. Partial credit: ${k.partialCredit}.`); break;
    case "NUMERIC": {
      const unit = item.stimulus.expectedUnit ? ` ${item.stimulus.expectedUnit}` : "";
      lines.push(`Correct answer: ${k.key.value}${unit}.`);
      if (k.key.absoluteTolerance > 0) lines.push(`Accept answers within ${k.key.absoluteTolerance} of ${k.key.value}.`);
      if (k.key.acceptedUnits.length) lines.push(`Accepted units: ${k.key.acceptedUnits.join(", ")}. Right value with a missing or wrong unit earns ${k.key.wrongUnitCredit} of the credit.`);
      break;
    }
    case "ORDERING": lines.push(`Correct order: ${k.correctOrder.map((id) => named(id, "orderingElements")).join(", then ")}. Partial credit: ${k.partialCredit}.`); break;
    case "MATCHING": lines.push(`Correct matches: ${k.pairs.map((p) => `${named(p.leftId, "matchingLeft")} with ${named(p.rightId, "matchingRight")}`).join("; ")}. Partial credit: ${k.partialCredit}.`); break;
    case "SHORT_CONSTRUCTED": lines.push(`Correct answer: ${k.acceptedAnswers.map(quote).join(" or ")}. ${k.autoScore === "HUMAN_ONLY" ? "A teacher marks this answer." : "Accept these answers after normalising case and spaces."}`); break;
    case "RUBRIC":
      lines.push("Score each criterion separately, then add the points.");
      for (const c of k.rubric.criteria) lines.push(`${c.title} (${c.criterionId}): ${c.levels.map((l) => `${pts(l.points)} = ${l.descriptor}`).join("; ")}.`);
      break;
  }
  if (spec.modelAnswer) lines.push(`Model answer: ${spec.modelAnswer}`);
  if (spec.explanation) lines.push(`Why: ${spec.explanation}`);
  for (const f of spec.optionFeedback ?? []) lines.push(`If a learner chose ${named(f.optionId)}: ${f.text}`);
  for (const m of spec.misconceptionSignals) lines.push(`Response ${m.responsePattern} signals misconception ${m.misconceptionId}; use the matching intervention in the teacher guide.`);
  for (const n of spec.moderationNotes) lines.push(`Moderation note: ${n}`);
  if (spec.marking?.secondMarker === "REQUIRED_QUALIFIED_HUMAN") lines.push(`A second qualified teacher marks this item${spec.marking.tolerancePoints === undefined ? "" : ` (tolerance ${pts(spec.marking.tolerancePoints)})`}.`);
  return { heading: item.itemId, text: lines.join("\n") };
}

// ─── validation of authored entries ──────────────────────────────────────────────────────────────────────────────
const NUMBERISH = /^-?\d+(\.\d+)?$/;
/**
 * A fact alternative is stated as a whole token: numbers not inside other numbers and SIGNED (a "7" inside "-7" is not
 * a 7: M1 REVISE negative probe), ids not inside other ids.
 */
function states(text: string, alt: string): boolean {
  const a = alt.trim();
  if (!a) return false;
  const escaped = a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = NUMBERISH.test(a) ? new RegExp(`(?<![\\d.-])${escaped}(?![\\d]|\\.\\d)`) : new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`, "i");
  return re.test(normalise(text));
}
const CLAIM = /\b(?:correct answers?|answers?|key)\s*:\s*([^\n]+?)(?:\.(?:\s|$)|\n|$)/gi;
// ─── scoring instructions bound to structured facts (T2 M1 REVISE 12-17 P1; CoS-INTERIM REVISE 12-18 on 4a306cfe) ────
/**
 * Default deny. Every sentence of an authored entry that is not a verbatim canonical sentence is classified:
 * - FEEDBACK ("If a learner chose/writes X: ..."): may correct a wrong response, never credit it;
 * - REFUSAL ("Do not accept X", "Award no credit for X"): may name distractors only, and nothing after it may credit;
 * - CREDIT (any credit or correctness word: accept, award, credit, marks, points, correct, right, valid, true, counts
 *   as ...): may name only correct answers and spec score values; a credit word after a negator is ambiguous;
 * - anything else: may name only numbers of the validated item and spec, unless it is a marked explanation
 *   ("Why:", "Model answer:", "Working:"); it may never name a wrong option.
 * Number words are read as digits. Verbatim spec text (rubric descriptors, explanation, model answer, notes, option
 * feedback, the item prompt) is bound by construction and removed before the analysis.
 */
const CREDIT_WORD = /\b(?:accept(?:s|ed|able)?|award(?:s|ed)?|credit(?:s|ed)?|marks?|points?|scores?d?|correct|right|valid|true|counts? as|counted as|treat(?:s|ed)?|same as|equivalent (?:to|with)|counts? like|count(?:s|ed)? \S+ (?:like|as)|interchangeabl[ey]|as good as)\b/i;
const NEGATOR = /\b(?:not|never|no|none|except|rather than|instead of|without|neither|nor)\b|n't\b/i;
const REFUSAL = /^(?:(?:do not|don't|never)\s+(?:accept|award|give|credit)\b|(?:award|give)s?\s+no\s+(?:credit|marks?|points?)\b|no\s+(?:credit|marks?|points?)\s+for\b)/i;
const EXPLANATION = /^(?:why|model answer|working|explanation|reason)\s*:/i;
const FEEDBACK_CONDITION = /^\s*(?:if|when) (?:a|the) learner (?:chose|chooses|picks|answers|writes|gives|says) ([^:,]+)[:,]/i;
const NUMBER_TOKEN = /(?<![A-Za-z0-9_.\/-])-?\d+(?:\.\d+)?(?:\/\d+)?(?![A-Za-z0-9_])/g;
const OPTION_LISTS = ["options", "orderingElements", "matchingLeft", "matchingRight"] as const;
const numbersOf = (text: string) => [...text.matchAll(NUMBER_TOKEN)].map((m) => m[0]);

/** Score values the spec defines: the only numbers an "N point(s)" instruction may award. */
function scoreValues(spec: ProtectedScoringSpec): Set<string> {
  const k = spec.key, out = new Set<string>(["0", String(spec.maxPoints)]);
  if (k.kind === "RUBRIC") { let total = 0; for (const c of k.rubric.criteria) { for (const l of c.levels) out.add(String(l.points)); total += Math.max(0, ...c.levels.map((l) => l.points)); } out.add(String(total)); }
  if (spec.marking?.tolerancePoints !== undefined) out.add(String(spec.marking.tolerancePoints));
  return out;
}
const POINTS_CLAIM = /(?<![\d.])(-?\d+(?:\.\d+)?)\s*(?:points?|marks?)\b/gi;
/** Score amounts are validated only in labelled point claims. */
function creditNumbers(spec: ProtectedScoringSpec): Set<string> {
  const k = spec.key, out = spec.key.kind === "RUBRIC" ? scoreValues(spec) : new Set<string>();
  if (k.kind === "NUMERIC") out.add(String(k.key.value));
  if (k.kind === "SHORT_CONSTRUCTED") for (const a of k.acceptedAnswers) if (NUMBERISH.test(a.trim())) out.add(a.trim());
  return out;
}
/** Verbatim validated text an authored sentence may restate (removed before the analysis; never a mention). */
function specTexts(item: AssessmentItemV2, spec: ProtectedScoringSpec): string[] {
  const k = spec.key;
  return [item.stimulus.prompt, spec.modelAnswer, spec.explanation, ...spec.moderationNotes, ...(spec.optionFeedback ?? []).map((f) => f.text),
    ...(k.kind === "RUBRIC" ? k.rubric.criteria.flatMap((c) => [c.title, ...c.levels.map((l) => l.descriptor)]) : [])]
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => digitsForWords(normalise(x)).trim().replace(/[.!?;]+$/, "")) // read exactly as authored sentences are
    .sort((x, y) => y.length - x.length);
}

const DIRECT_NEGATION = /(?:\bnot|\bnever|\bno|n't)\s+(?:(?:be|been|is|are|was|get|gets|earn|earns|any|full)\s+)*$/i;
/** True when some credit word in the text is not directly negated. */
const affirmedCredit = (text: string) => [...text.matchAll(new RegExp(CREDIT_WORD.source, "gi"))].some((m) => !DIRECT_NEGATION.test(text.slice(0, m.index)));

function scoringInstructionProblems(item: AssessmentItemV2, spec: ProtectedScoringSpec, text: string): string[] {
  const problems: string[] = [];
  const canonical = new Set(sentencesOf(renderCanonicalEntry(item, spec, spec.key.kind === "RUBRIC" ? "ANALYTIC_RUBRIC" : "KEYED").text));
  const facts = canonicalFacts(item, spec), credit = creditNumbers(spec), scores = scoreValues(spec), verbatim = specTexts(item, spec);
  // Numbers a non-credit sentence may name: the credit numbers plus every number of the validated item and spec.
  const loose = new Set([...credit, ...verbatim.flatMap(numbersOf), ...OPTION_LISTS.flatMap((l) => item.stimulus[l] ?? []).flatMap((o) => numbersOf(o.text ?? ""))]);
  const correct = (alt: string) => facts.some((alts) => alts.some((a) => a.trim().toLowerCase() === alt.trim().toLowerCase()));
  const choiceKind = ["SINGLE_SELECT", "MULTI_SELECT"].includes(spec.key.kind);
  const options = OPTION_LISTS.flatMap((list) => item.stimulus[list] ?? []).flatMap((o) => [o.optionId, o.text].filter(Boolean) as string[]);
  const wrongOptionsIn = (segment: string) => choiceKind ? options.filter((o) => !correct(o) && states(segment, o)) : [];
  const correctIn = (segment: string) => facts.some((alts) => alts.some((a) => states(segment, a)));
  // Sentences of the validated spec text (explanation, model answer, descriptors, ...) are bound by construction, whether
  // an authored sentence restates one whole or embeds it ("Model answer: <spec sentence>").
  const specSentences = new Set(verbatim.flatMap((v) => sentencesOf(v)).map((x) => x.replace(/[.!?;]+$/, "")));
  const fragments = [...specSentences].sort((x, y) => y.length - x.length);
  /** The sentence with verbatim spec text and named option texts removed: what the author added. */
  const authoredPart = (sentence: string) => {
    let rest = sentence;
    for (const v of [...verbatim, ...fragments]) if (v.length >= 8) rest = rest.split(v).join(" ");
    for (const o of options) if (states(rest, o)) rest = rest.split(o).join(" ");
    return rest;
  };
  const descriptorWords = spec.key.kind === "RUBRIC"
    ? spec.key.rubric.criteria.flatMap((c) => c.levels.flatMap((l) => l.descriptor.toLowerCase().match(/[a-z]{4,}/g) ?? [])) : [];

  for (const raw of sentencesOf(text)) {
    if (canonical.has(raw) || specSentences.has(raw.replace(/[.!?;]+$/, ""))) continue;
    const sentence = digitsForWords(raw);
    const added = authoredPart(sentence);
    const condition = FEEDBACK_CONDITION.exec(sentence);
    if (condition) {
      const named = digitsForWords(condition[1]);
      const remainder = sentence.slice(condition[0].length);
      const wrongResponse = wrongOptionsIn(named).length > 0 || numbersOf(named).some((n) => !correctIn(n));
      if (wrongResponse && CREDIT_WORD.test(remainder) && !REFUSAL.test(remainder.trim()) && !/\bno (?:credit|marks?|points?)\b|\bnot (?:correct|right|valid)\b/i.test(remainder))
        problems.push("feedback_credits_wrong_choice");
      continue;
    }
    const refusal = REFUSAL.exec(sentence);
    if (refusal) {
      if (correctIn(sentence)) problems.push("claim_denies_correct_answer");
      if (CREDIT_WORD.test(sentence.slice(refusal[0].length).replace(/\b(?:credit|marks?|points?)\b/gi, " "))) problems.push("scoring_instruction_ambiguous");
      continue;
    }
    if (CREDIT_WORD.test(sentence)) {
      if (wrongOptionsIn(sentence).length) problems.push("claim_conflicts_with_spec");
      if ([...added.matchAll(POINTS_CLAIM)].some((m) => !scores.has(m[1]))) problems.push(spec.key.kind === "RUBRIC" ? "rubric_points_unbound" : "points_unbound");
      if (numbersOf(added.replace(POINTS_CLAIM, " ")).some((n) => !credit.has(n) && !(spec.key.kind !== "RUBRIC" && spec.key.kind !== "NUMERIC" && correct(n))))
        problems.push(spec.key.kind === "RUBRIC" ? "rubric_number_unbound" : "claim_conflicts_with_spec");
      const negated = added.search(NEGATOR);
      if (negated >= 0) {
        // The refused part is read on the full sentence (option texts intact): refusing the correct answer is refused.
        if (correctIn(sentence.slice(Math.max(0, sentence.search(NEGATOR))))) problems.push("claim_denies_correct_answer");
        // Ambiguous: a credit word is AFFIRMED while a negator stands elsewhere ("Do not hesitate to award", "Accept not
        // only 13 but also 14"). A directly negated credit word ("never scored", "no credit", "not correct") refuses.
        if (affirmedCredit(added)) problems.push("scoring_instruction_ambiguous");
      }
      if (descriptorWords.some((w) => new RegExp(`\\b(?:un|in|non-?)${w}\\b`, "i").test(added))) problems.push("rubric_descriptor_contradicted");
      continue;
    }
    // Neither feedback, refusal nor credit: default deny of anything the validated item and spec do not contain.
    if (wrongOptionsIn(sentence).length) problems.push("statement_names_wrong_option");
    if (!EXPLANATION.test(sentence) && numbersOf(added).some((n) => !loose.has(n) && !correct(n))) problems.push("statement_number_unbound");
  }
  return problems;
}

/** Problems with one authored entry against the canonical item + spec (empty = agrees). Never repaired. */
export function authoredEntryProblems(item: AssessmentItemV2, spec: ProtectedScoringSpec, text: string): string[] {
  const problems: string[] = [];
  const facts = canonicalFacts(item, spec);
  facts.forEach((alts, i) => { if (!alts.some((a) => states(text, a))) problems.push(`fact_missing_${i}`); });
  if (spec.key.kind !== "RUBRIC") {
    // Every explicit answer claim must state a canonical fact (catches "Correct answer: 3/8" when the key is 2/8).
    for (const m of normalise(text).matchAll(CLAIM)) if (!facts.some((alts) => alts.some((a) => states(m[1], a)))) problems.push("claim_conflicts_with_spec");
  }
  problems.push(...scoringInstructionProblems(item, spec, text));
  return [...new Set(problems)];
}

// ─── derivation ──────────────────────────────────────────────────────────────────────────────────────────────────
export function deriveProtectedDocuments(blueprint: UnitBlueprint, artifacts: readonly FactoryArtifact[], options: { executionId: string }): ProtectedDerivationResult {
  const codes: string[] = [];
  const records: ProtectedSectionRecord[] = [];
  const targetOf = (kind: ProtectedDocumentKind) => blueprint.resources.filter((r) => r.kind === kind);
  const docIds: Record<ProtectedDocumentKind, string | null> = { ANSWER_KEY: null, RUBRIC: null };
  for (const kind of ["ANSWER_KEY", "RUBRIC"] as const) {
    const planned = targetOf(kind);
    if (planned.length > 1) codes.push(`protected_document_ambiguous:${kind}`);
    else if (planned.length === 1) {
      if (planned[0].audience !== "REVIEWER_ONLY") codes.push(`protected_document_audience:${planned[0].id}`);
      docIds[kind] = planned[0].id;
    }
  }
  const scoringOf = (itemId: string): ItemScoring | null => {
    const s = [...new Set(blueprint.assessmentPlan.filter((t) => t.itemIds.includes(itemId)).map((t) => t.scoring))];
    return s.length === 1 ? s[0] : null;
  };
  const authored = (docId: string | null) => {
    const a = docId ? artifacts.find((x) => x.id === docId) : undefined;
    return a?.payload.kind === "DOCUMENT" ? a.payload : null;
  };
  /** Items already refused for a root cause; their authored entries are not re-reported as extra. */
  const failed = new Set<string>();
  const fail = (itemId: string, code: string) => { failed.add(itemId); codes.push(code); };
  const allItemIds = new Set(artifacts.flatMap((a) => a.payload.kind === "ASSESSMENT" ? a.payload.items.map((i) => i.itemId) : []));
  const sections: Record<string, { heading: string; text: string }[]> = {};
  const used: Record<string, Set<string>> = {};
  for (const kind of ["ANSWER_KEY", "RUBRIC"] as const) {
    const id = docIds[kind];
    if (!id) continue;
    const doc = authored(id);
    // Authored front matter (headings that are not item ids) is kept ahead of the entries; item headings are checked below.
    sections[id] = (doc?.sections ?? []).filter((s) => !allItemIds.has(s.heading.trim())).map((s) => ({ heading: s.heading, text: s.text }));
    used[id] = new Set();
    const counts = new Map<string, number>();
    for (const s of doc?.sections ?? []) if (allItemIds.has(s.heading.trim())) counts.set(s.heading.trim(), (counts.get(s.heading.trim()) ?? 0) + 1);
    for (const [h, n] of counts) if (n > 1) codes.push(`protected_section_duplicate:${id}:${h}`);
  }

  for (const artifact of artifacts) {
    if (artifact.payload.kind !== "ASSESSMENT") continue;
    const { form, items, specs } = artifact.payload;
    for (const ref of form.items) {
      const item = items.find((i) => i.itemId === ref.itemId && i.version === ref.itemVersion);
      const spec = specs.find((s) => s.itemId === ref.itemId && s.itemVersion === ref.itemVersion);
      if (!item || !spec) { fail(ref.itemId, `protected_item_or_spec_missing:${ref.itemId}`); continue; }
      const specHash = hashScoringSpec(spec);
      if (item.scoringSpecHash !== specHash) { fail(item.itemId, `protected_spec_hash_mismatch:${item.itemId}`); continue; }
      if (item.itemHash !== hashItem(item)) { fail(item.itemId, `protected_item_hash_mismatch:${item.itemId}`); continue; }
      const scoring = scoringOf(item.itemId);
      if (!scoring) { fail(item.itemId, `protected_item_scoring_unplanned:${item.itemId}`); continue; }
      const kind: ProtectedDocumentKind = spec.key.kind === "RUBRIC" ? "RUBRIC" : "ANSWER_KEY";
      if (kind === "RUBRIC" && scoring !== "ANALYTIC_RUBRIC") { fail(item.itemId, `protected_rubric_scoring_mismatch:${item.itemId}`); continue; }
      const docId = docIds[kind];
      if (!docId) { codes.push(`protected_document_unplanned:${kind}:${item.itemId}`); continue; }
      if (used[docId].has(item.itemId)) { codes.push(`protected_item_duplicate:${item.itemId}`); continue; }
      used[docId].add(item.itemId);
      const authoredSection = authored(docId)?.sections.find((s) => s.heading.trim() === item.itemId);
      let section: { heading: string; text: string };
      let provenance: SectionProvenance;
      if (authoredSection) {
        const problems = authoredEntryProblems(item, spec, authoredSection.text);
        if (problems.length) { codes.push(...problems.map((p) => `protected_authored_conflict:${docId}:${item.itemId}:${p}`)); continue; }
        section = { heading: item.itemId, text: authoredSection.text };
        provenance = "AUTHORED";
      } else {
        section = renderCanonicalEntry(item, spec, scoring);
        provenance = "DERIVED";
      }
      sections[docId].push(section);
      records.push({ sectionId: `${docId}#${item.itemId}`, documentId: docId, documentKind: kind,
        source: { resourceId: artifact.id, version: artifact.version, hash: artifact.contentHash },
        itemId: item.itemId, itemVersion: item.version, itemHash: item.itemHash, specHash, scoring,
        sectionDigest: sectionDigest(section), provenance, executionId: options.executionId });
    }
  }
  // Authored item entries that answer no item of their document's kind (wrong document, or an item not in any form).
  for (const kind of ["ANSWER_KEY", "RUBRIC"] as const) {
    const id = docIds[kind];
    if (!id) continue;
    for (const s of authored(id)?.sections ?? []) if (allItemIds.has(s.heading.trim()) && !used[id].has(s.heading.trim()) && !failed.has(s.heading.trim())) codes.push(`protected_section_extra:${id}:${s.heading.trim()}`);
  }

  const status = codes.length ? "REFUSED" : "ASSEMBLED";
  const documents: Record<string, DocumentCandidate> = {};
  if (status === "ASSEMBLED") for (const kind of ["ANSWER_KEY", "RUBRIC"] as const) {
    const id = docIds[kind];
    if (!id) continue;
    const base = authored(id);
    documents[id] = { kind: "DOCUMENT", title: base?.title ?? (kind === "ANSWER_KEY" ? "Answer key" : "Rubric"),
      sections: sections[id],
      textAlternative: base?.textAlternative ?? "Text document; every entry is written in words.",
      keyboardPath: base?.keyboardPath ?? "Read the entries in order, top to bottom.",
      offlineInstructions: base?.offlineInstructions ?? "Print the document or copy it into the teacher's marking book.",
      references: [...(base?.references ?? [])] };
  }
  return { version: PROTECTED_DERIVATION_VERSION, status, documents: status === "ASSEMBLED" ? documents : {}, records: status === "ASSEMBLED" ? records : [], codes: [...new Set(codes)] };
}

// ─── C6 trusted assembly record (CoS assemblyRecord.ts) ──────────────────────────────────────────────────────────
export type ProtectedAssembly = Readonly<{
  status: "ASSEMBLED" | "REFUSED";
  codes: readonly string[];
  /** The input artifacts with the answer key and rubric replaced by the assembled documents (re-hashed). */
  artifacts: readonly FactoryArtifact[];
  records: readonly AssemblyRecord[];
  derivation: ProtectedDerivationResult;
}>;

/**
 * Assemble the protected documents and their C6 records. `authorRequest(docId)`: the gate requestHash of the request
 * that produced the authored document (AUTHORED sections and front matter bind to it); null if the document was not
 * model-authored. A replaced document must have no dependents (their pinned hashes would go stale): refused, not re-pinned.
 */
export function buildProtectedAssembly(blueprint: UnitBlueprint, artifacts: readonly FactoryArtifact[],
  options: { executionId: string; rulesSha256: string; authorRequest: (documentId: string) => string | null }): ProtectedAssembly {
  const derivation = deriveProtectedDocuments(blueprint, artifacts, { executionId: options.executionId });
  const refused = (codes: string[]): ProtectedAssembly => ({ status: "REFUSED", codes, artifacts, records: [], derivation });
  if (derivation.status !== "ASSEMBLED") return refused([...derivation.codes]);
  const codes: string[] = [];
  const out = [...artifacts];
  const records: AssemblyRecord[] = [];
  for (const [docId, doc] of Object.entries(derivation.documents)) {
    const at = out.findIndex((a) => a.id === docId);
    if (at < 0) { codes.push(`protected_document_artifact_missing:${docId}`); continue; }
    const dependents = out.filter((a) => a.dependencies.some((d) => d.id === docId)).map((a) => a.id);
    if (dependents.length) { codes.push(...dependents.map((d) => `protected_document_has_dependent:${docId}:${d}`)); continue; }
    const { contentHash: _old, ...body } = { ...out[at], payload: doc };
    const assembled: FactoryArtifact = { ...body, contentHash: artifactHash(body) };
    out[at] = assembled;
    const meta = protectedSectionMeta(assembled, derivation.records, artifacts, options.authorRequest(docId));
    records.push(buildAssemblyRecord({ document: assembled, executionId: options.executionId, rulesSha256: options.rulesSha256, sections: meta }));
  }
  if (codes.length) return refused(codes);
  return { status: "ASSEMBLED", codes: [], artifacts: out, records, derivation };
}

export type SectionMeta = Omit<AssemblySection, "documentId" | "executionId" | "sectionDigest" | "heading" | "sectionIndex">;
/**
 * C6 metadata for every section of an assembled protected document, in document order: item entries carry their
 * derivation provenance and the independently recomputed item/spec binding of their source; other sections (front
 * matter) are AUTHORED. AUTHORED sections bind to `request` (the author's final accepted gate request).
 */
export function protectedSectionMeta(document: FactoryArtifact, derivation: readonly ProtectedSectionRecord[], artifacts: readonly FactoryArtifact[], request: string | null): SectionMeta[] {
  const sections = (document.payload as DocumentCandidate).sections;
  return sections.map((section): SectionMeta => {
    const rec = derivation.find((r) => r.documentId === document.id && r.itemId === section.heading);
    if (!rec) return { source: null, itemId: null, itemVersion: null, itemHash: null, specHash: null, scored: false, provenance: "AUTHORED", requestSha256: request };
    const source = artifacts.find((a) => a.id === rec.source.resourceId);
    const b = source ? itemBinding(source, rec.itemId) : null;
    return { source: source ? { resourceId: source.id, version: source.version, contentHash: source.contentHash } : { resourceId: rec.source.resourceId, version: rec.source.version, contentHash: rec.source.hash },
      itemId: rec.itemId, itemVersion: b?.itemVersion ?? rec.itemVersion, itemHash: b?.itemHash ?? null, specHash: b?.specHash ?? null,
      scored: rec.scoring !== "NOT_SCORED", provenance: rec.provenance, requestSha256: rec.provenance === "AUTHORED" ? request : null };
  });
}

/** The deriver CoS's verifyAssemblyRecord re-runs: a DERIVED section must reproduce byte for byte from its source. */
export function protectedDeriver(blueprint: UnitBlueprint) {
  return (section: AssemblySection, source: FactoryArtifact): { heading: string; text: string } | null => {
    if (section.itemId === null || source.payload.kind !== "ASSESSMENT") return null;
    const item = source.payload.items.find((i) => i.itemId === section.itemId);
    const spec = source.payload.specs.find((x) => x.itemId === section.itemId);
    const scoring = [...new Set(blueprint.assessmentPlan.filter((t) => t.itemIds.includes(section.itemId!)).map((t) => t.scoring))];
    return item && spec && scoring.length === 1 ? renderCanonicalEntry(item, spec, scoring[0]) : null;
  };
}
