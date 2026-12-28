/**
 * Trusted assembly record (T2 dependency ruling 2026-12-14; agreed CoS/T1 per-section interface).
 *
 * The record sits OUTSIDE the frozen declared dependsOn list (T2 ruling item 2): a section may be derived from any planned
 * resource, so the AR1 v11 answer key can bind classwork, homework and retention items and the rubric the transfer task,
 * without changing the frozen order or adding any model recipient. Nothing here widens an outbound payload.
 *
 * Teacher-facing DOCUMENT resources (teacher guide, answer key, rubric) are assembled section by section. Each section
 * is either DERIVED (built deterministically by code from a validated source item, no model call) or AUTHORED (model
 * output, bound to the exact provider request through requestSha256). The record pins, for every section, the source
 * resource at exact bytes, the source item at exact bytes, the section bytes, and the execution that produced it.
 *
 * verifyAssemblyRecord() is a gate, not a repair: it reports every failure code and never infers a missing value.
 * Permanent zero-cost controls (owner 12-14; T2 ruling) are the negative tests in
 * __tests__/factory-c6-assembly-record.test.ts: untracked source, changed spec, wrong body, missing and duplicate
 * section, stale receipt and mixed run. The record never states acceptance.
 */
import { digest, type UnitBlueprint } from "./blueprint";
import type { DocumentCandidate, FactoryArtifact } from "./types";

export const ASSEMBLY_RECORD_VERSION = "factory-assembly-record/1.0.0";
export type SectionProvenance = "DERIVED" | "AUTHORED";

export type AssemblySection = {
  sectionIndex: number;
  heading: string;
  documentId: string;
  /** The resource the section is built from: any planned resource, pinned to exact bytes. */
  source: { resourceId: string; version: string; contentHash: string } | null;
  /** The validated item the section is derived from (answer key and rubric); null for sections not tied to one item. */
  itemId: string | null;
  itemVersion: string | null;
  /** Independently recomputed canonical hashes of the item content and of its protected scoring spec. */
  itemHash: string | null;
  specHash: string | null;
  /** Whether the entry counts toward a score. Must agree with the plan: optional unscored tasks are never scored. */
  scored: boolean;
  /** sha256 over the canonical section bytes ({heading, text}). */
  sectionDigest: string;
  provenance: SectionProvenance;
  executionId: string;
  /** AUTHORED only: the provider request this section came from, equal to the gate receipt's requestHash. */
  requestSha256: string | null;
};

export type AssemblyRecord = {
  schemaVersion: typeof ASSEMBLY_RECORD_VERSION;
  documentId: string;
  documentContentHash: string;
  executionId: string;
  /** The sha256 of the order's factory-rules file the run was bound to (proof.orderRules.rulesSha256). */
  rulesSha256: string;
  sections: AssemblySection[];
  recordHash: string;
};

const HEX64 = /^[a-f0-9]{64}$/;

export function sectionDigest(section: { heading: string; text: string }): string {
  return digest("factory-assembly-section", { heading: section.heading, text: section.text });
}

/** The validated item and its protected scoring spec in a source artifact, hashed independently. Null when absent. */
export function itemBinding(artifact: FactoryArtifact, itemId: string): { itemVersion: string; itemHash: string; specHash: string } | null {
  const p = artifact.payload as { kind: string; items?: { itemId: string; version: string }[]; specs?: { itemId: string }[] };
  if (p.kind !== "ASSESSMENT") return null;
  const item = (p.items ?? []).find((i) => i.itemId === itemId), spec = (p.specs ?? []).find((x) => x.itemId === itemId);
  if (!item || !spec) return null;
  return { itemVersion: item.version, itemHash: digest("factory-assembly-item", item), specHash: digest("factory-assembly-spec", spec) };
}
export const itemHashOf = (artifact: FactoryArtifact, itemId: string) => itemBinding(artifact, itemId)?.itemHash ?? null;

export function buildAssemblyRecord(input: {
  document: FactoryArtifact; executionId: string; rulesSha256: string;
  sections: Omit<AssemblySection, "documentId" | "executionId" | "sectionDigest" | "heading" | "sectionIndex">[];
}): AssemblyRecord {
  const doc = input.document.payload as DocumentCandidate;
  const sections = doc.sections.map((s, i): AssemblySection => {
    const meta = input.sections[i];
    if (!meta) throw new Error(`assembly_section_meta_missing:${input.document.id}#${i}`);
    return { sectionIndex: i, heading: s.heading, documentId: input.document.id, ...meta, sectionDigest: sectionDigest(s), executionId: input.executionId };
  });
  const body: Omit<AssemblyRecord, "recordHash"> = { schemaVersion: ASSEMBLY_RECORD_VERSION, documentId: input.document.id, documentContentHash: input.document.contentHash,
    executionId: input.executionId, rulesSha256: input.rulesSha256, sections };
  return { ...body, recordHash: digest("factory-assembly-record", body) };
}

/**
 * Verify one document's record against the planned blueprint, the actual artifacts and the run's gate receipts.
 * `receipts`: the requestHash of every provider request the gate dispatched in this execution.
 * `derive`: re-runs the deterministic derivation; a DERIVED section must reproduce byte for byte. Without it every
 *   DERIVED section fails (assembly_derivation_verifier_missing): reproduction is never skipped.
 */
export function verifyAssemblyRecord(input: {
  blueprint: UnitBlueprint; artifacts: readonly FactoryArtifact[]; record: AssemblyRecord;
  executionId: string; rulesSha256: string; receipts: ReadonlySet<string>;
  derive?: (section: AssemblySection, source: FactoryArtifact) => { heading: string; text: string } | null;
}): string[] {
  const f: string[] = [];
  const { record: r } = input;
  const { recordHash, ...body } = r;
  if (digest("factory-assembly-record", body) !== recordHash) f.push(`assembly_record_hash_mismatch:${r.documentId}`);
  if (r.schemaVersion !== ASSEMBLY_RECORD_VERSION) f.push(`assembly_record_version:${r.documentId}`);
  if (r.executionId !== input.executionId) f.push(`assembly_mixed_run:${r.documentId}`);
  if (r.rulesSha256 !== input.rulesSha256) f.push(`assembly_rules_mismatch:${r.documentId}`);
  const doc = input.artifacts.find((a) => a.id === r.documentId);
  const plan = input.blueprint.resources.find((x) => x.id === r.documentId);
  if (!doc || !plan) { f.push(`assembly_document_unplanned_or_missing:${r.documentId}`); return f; }
  if (doc.contentHash !== r.documentContentHash) f.push(`assembly_document_stale:${r.documentId}`);
  const sections = (doc.payload as DocumentCandidate).sections ?? [];

  // Exactly one record entry per document section, in order: missing, duplicate and extra entries all fail.
  const indices = r.sections.map((s) => s.sectionIndex);
  for (let i = 0; i < sections.length; i++) {
    const n = indices.filter((x) => x === i).length;
    if (n === 0) f.push(`assembly_section_missing:${r.documentId}#${i}`);
    if (n > 1) f.push(`assembly_section_duplicate:${r.documentId}#${i}`);
  }
  for (const i of indices) if (i < 0 || i >= sections.length) f.push(`assembly_section_unknown:${r.documentId}#${i}`);

  for (const s of r.sections) {
    const at = `${r.documentId}#${s.sectionIndex}`;
    const actual = sections[s.sectionIndex];
    if (s.documentId !== r.documentId) f.push(`assembly_section_foreign_document:${at}`);
    if (s.executionId !== input.executionId) f.push(`assembly_mixed_run:${at}`);
    if (actual && (actual.heading !== s.heading || sectionDigest(actual) !== s.sectionDigest)) f.push(`assembly_wrong_body:${at}`);
    if (!HEX64.test(s.sectionDigest)) f.push(`assembly_digest_malformed:${at}`);

    // Source: any planned resource (record sits outside the frozen dependsOn), pinned to the artifact exact bytes.
    let source: FactoryArtifact | undefined;
    if (s.source) {
      if (!input.blueprint.resources.some((x) => x.id === s.source!.resourceId)) f.push(`assembly_source_unplanned:${at}:${s.source.resourceId}`);
      source = input.artifacts.find((a) => a.id === s.source!.resourceId);
      if (!source) f.push(`assembly_source_missing:${at}:${s.source.resourceId}`);
      else if (source.version !== s.source.version || source.contentHash !== s.source.contentHash) f.push(`assembly_source_stale:${at}:${s.source.resourceId}`);
    }
    if (s.itemId !== null) {
      if (!source) f.push(`assembly_item_without_source:${at}`);
      else {
        const b = itemBinding(source, s.itemId);
        if (b === null) f.push(`assembly_item_missing:${at}:${s.itemId}`);
        else {
          if (b.itemVersion !== s.itemVersion) f.push(`assembly_item_version_changed:${at}:${s.itemId}`);
          if (b.itemHash !== s.itemHash) f.push(`assembly_item_changed:${at}:${s.itemId}`);
          if (b.specHash !== s.specHash) f.push(`assembly_spec_changed:${at}:${s.itemId}`);
        }
      }
    } else if (s.itemHash !== null || s.specHash !== null || s.itemVersion !== null) f.push(`assembly_item_hash_without_item:${at}`);

    if (s.provenance === "DERIVED") {
      // Derived sections are code output: no model request, a pinned source, and exact reproduction (mandatory).
      if (s.requestSha256 !== null) f.push(`assembly_derived_with_request:${at}`);
      if (!s.source) f.push(`assembly_derived_without_source:${at}`);
      // Atlas M1 review 12-17 item 1: reproduction is mandatory. A DERIVED section verified without a deriver fails closed.
      if (!input.derive) f.push(`assembly_derivation_verifier_missing:${at}`);
      else if (source && actual) {
        const again = input.derive(s, source);
        if (!again || sectionDigest(again) !== sectionDigest(actual) || again.heading !== actual.heading) f.push(`assembly_derivation_not_reproducible:${at}`);
      }
    } else if (s.provenance === "AUTHORED") {
      if (s.requestSha256 === null || !HEX64.test(s.requestSha256)) f.push(`assembly_authored_unbound:${at}`);
      else if (!input.receipts.has(s.requestSha256)) f.push(`assembly_stale_receipt:${at}`);
    } else f.push(`assembly_provenance_unknown:${at}`);
  }
  return f;
}

/**
 * Coverage (T2 ruling item 2): every required KEYED item has exactly one answer-key entry and every ANALYTIC_RUBRIC item
 * exactly one rubric entry, each bound to the resource that holds it. Optional unscored tasks (the extension) stay
 * unscored: an entry for one of their items is refused even if a worked solution exists.
 */
export function verifyAssemblyCoverage(blueprint: UnitBlueprint, records: { answerKey: AssemblyRecord; rubric: AssemblyRecord }): string[] {
  const f: string[] = [];
  const want = (scoring: string) => (blueprint.assessmentPlan ?? []).filter((t) => t.scoring === scoring && t.optional !== true).flatMap((t) => t.itemIds.map((i) => `${t.resourceId}:${i}`));
  const have = (r: AssemblyRecord) => r.sections.filter((s) => s.itemId !== null && s.scored).map((s) => `${s.source?.resourceId}:${s.itemId}`);
  for (const [name, r, scoring] of [["answer_key", records.answerKey, "KEYED"], ["rubric", records.rubric, "ANALYTIC_RUBRIC"]] as const) {
    const w = want(scoring), h = have(r);
    for (const k of w) { const n = h.filter((x) => x === k).length; if (n === 0) f.push(`coverage_missing:${name}:${k}`); if (n > 1) f.push(`coverage_duplicate:${name}:${k}`); }
    for (const k of new Set(h)) if (!w.includes(k)) f.push(`coverage_extra:${name}:${k}`);
  }
  const unscored = (blueprint.assessmentPlan ?? []).filter((t) => t.scoring === "NOT_SCORED").flatMap((t) => t.itemIds.map((i) => `${t.resourceId}:${i}`));
  for (const k of [...have(records.answerKey), ...have(records.rubric)]) if (unscored.includes(k)) f.push(`coverage_unscored_task_scored:${k}`);
  // An unscored entry is allowed only for an unscored task (e.g. an extension worked solution), never to hide a scored item.
  const scoredPlan = [...want("KEYED"), ...want("ANALYTIC_RUBRIC")];
  for (const s of [...records.answerKey.sections, ...records.rubric.sections])
    if (s.itemId !== null && !s.scored && !unscored.includes(`${s.source?.resourceId}:${s.itemId}`))
      f.push(`coverage_unscored_entry_not_planned_unscored:${s.source?.resourceId}:${s.itemId}${scoredPlan.includes(`${s.source?.resourceId}:${s.itemId}`) ? ":scored_item" : ""}`);
  return f;
}
