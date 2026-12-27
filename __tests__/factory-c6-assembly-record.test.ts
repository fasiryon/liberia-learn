/**
 * Trusted assembly record + PERMANENT zero-cost controls (T2 AR1 v11 dependency ruling, items 2-3, 2026-12-14).
 * The AR1 reference package runs through the real factory path (mock transport, provenance FIXTURE: not AI generation).
 * Answer-key and rubric sections are DERIVED from the validated item + protected scoring spec of whichever planned
 * assessment holds them (outside the frozen dependsOn); teacher-guide sections are AUTHORED and bound to a gate receipt.
 * Every control must fail closed with its named code; none may be weakened to obtain a pass.
 */
import { describe, expect, it } from "vitest";
import { buildAssemblyRecord, itemBinding, verifyAssemblyCoverage, verifyAssemblyRecord, type AssemblyRecord, type AssemblySection } from "@/lib/content-factory/v2/assemblyRecord";
import { digest } from "@/lib/content-factory/v2/blueprint";
import { buildPackageManifest, verifyPackageManifest } from "@/lib/content-factory/v2/packageManifest";
import type { FactoryArtifact } from "@/lib/content-factory/v2/types";
import { ar1ReferenceDocuments } from "./fixtures/factory/reference/ar1ReferenceDocuments";
import { runReference } from "./fixtures/factory/reference/runReference";
import { buildProtectedAssembly } from "@/lib/content-factory/v2/protectedDocuments";

const EXEC = "exec-ar1-reference-0001", RULES = "7".repeat(64);
const req = (n: number) => digest("test-request", { n });
const AK = "g4-frac-obj4-answer-key", RB = "g4-frac-obj4-rubric", TG = "g4-frac-obj4-teacher-guide";
/** The four sources the frozen v11 answer key / rubric do not declare (T2 ruling item 3). */
const UNTRACKED = ["g4-frac-obj4-classwork", "g4-frac-obj4-homework", "g4-frac-obj4-retention", "g4-frac-obj4-transfer"];

type Section = Omit<AssemblySection, "documentId" | "executionId" | "sectionDigest" | "heading" | "sectionIndex">;
function derivedSections(doc: FactoryArtifact, artifacts: readonly FactoryArtifact[], blueprint: { assessmentPlan?: { resourceId: string; itemIds: string[]; scoring: string }[] }): Section[] {
  const unscored = new Set((blueprint.assessmentPlan ?? []).filter((t) => t.scoring === "NOT_SCORED").flatMap((t) => t.itemIds.map((i) => `${t.resourceId}:${i}`)));
  const assessments = artifacts.filter((a) => a.payload.kind === "ASSESSMENT");
  return (doc.payload as { sections: { heading: string }[] }).sections.map((s) => {
    const src = assessments.find((a) => itemBinding(a, s.heading) !== null);
    if (!src) throw new Error(`no validated source for ${doc.id}:${s.heading}`);
    return { source: { resourceId: src.id, version: src.version, contentHash: src.contentHash }, itemId: s.heading, ...itemBinding(src, s.heading)!,
      scored: !unscored.has(`${src.id}:${s.heading}`), provenance: "DERIVED" as const, requestSha256: null };
  });
}

async function setup() {
  const { blueprint, proof } = await runReference();
  const artifacts = proof.result.artifacts as FactoryArtifact[];
  const byId = (id: string) => artifacts.find((a) => a.id === id)!;
  const answerKey = buildAssemblyRecord({ document: byId(AK), executionId: EXEC, rulesSha256: RULES, sections: derivedSections(byId(AK), artifacts, blueprint) });
  const rubric = buildAssemblyRecord({ document: byId(RB), executionId: EXEC, rulesSha256: RULES, sections: derivedSections(byId(RB), artifacts, blueprint) });
  const lesson = byId("g4-frac-obj4-lesson");
  const guide = buildAssemblyRecord({ document: byId(TG), executionId: EXEC, rulesSha256: RULES,
    sections: (byId(TG).payload as { sections: unknown[] }).sections.map((_, i) => ({
      source: { resourceId: lesson.id, version: lesson.version, contentHash: lesson.contentHash }, itemId: null, itemVersion: null, itemHash: null, specHash: null, scored: false,
      provenance: "AUTHORED" as const, requestSha256: req(i) })) });
  const receipts = new Set(guide.sections.map((s) => s.requestSha256!));
  // The deterministic renderer stands in for T1's derivation: same code + same validated input = same bytes.
  const docs = ar1ReferenceDocuments(blueprint) as Record<string, { sections: { heading: string; text: string }[] }>;
  const derive = (s: AssemblySection) => docs[s.documentId]?.sections[s.sectionIndex] ?? null;
  const verify = (record: AssemblyRecord, over: Partial<Parameters<typeof verifyAssemblyRecord>[0]> = {}) =>
    verifyAssemblyRecord({ blueprint, artifacts, record, executionId: EXEC, rulesSha256: RULES, receipts, derive, ...over });
  /** Replace one artifact by a mutated copy, with a new content hash (as a regenerated resource would have). */
  const mutate = (id: string, f: (payload: Record<string, unknown>) => void) => {
    const copy = structuredClone(byId(id)); f(copy.payload as never); (copy as { contentHash: string }).contentHash = digest("mutated", copy.payload);
    return artifacts.map((a) => (a.id === id ? copy : a));
  };
  return { blueprint, artifacts, answerKey, rubric, guide, receipts, derive, verify, byId, mutate };
}
const reseal = (r: AssemblyRecord): AssemblyRecord => { const { recordHash: _h, ...body } = r; return { ...body, recordHash: digest("factory-assembly-record", body) }; };
const edit = (r: AssemblyRecord, f: (s: AssemblySection[]) => AssemblySection[]) => reseal({ ...r, sections: f(structuredClone(r.sections)) });

describe("C6 trusted assembly record: positive, fully bound AR1 package", () => {
  it("answer key 17 + rubric 2 DERIVED from pinned items and specs across all sources; guide AUTHORED with receipts; all verify and reproduce", async () => {
    const { blueprint, answerKey, rubric, guide, verify } = await setup();
    expect(answerKey.sections.length).toBe(17); expect(rubric.sections.length).toBe(2);
    // Sources outside the frozen dependsOn are bound by the record (the reason it exists).
    expect([...new Set([...answerKey.sections, ...rubric.sections].map((s) => s.source!.resourceId))].sort())
      .toEqual(expect.arrayContaining(UNTRACKED));
    for (const r of [answerKey, rubric, guide]) expect({ id: r.documentId, f: verify(r) }).toEqual({ id: r.documentId, f: [] });
    expect(verifyAssemblyCoverage(blueprint, { answerKey, rubric })).toEqual([]);
  });
  it("the record carries hashes and item ids only: no protected answer text", async () => {
    const { answerKey, byId } = await setup();
    const text = JSON.stringify(answerKey);
    for (const s of (byId(AK).payload as { sections: { text: string }[] }).sections) expect(text.includes(s.text)).toBe(false);
  });
});

describe("C6 permanent zero-cost controls (T2 ruling item 3; each must fail closed)", () => {
  it.each(UNTRACKED)("untracked source %s changed with unchanged item ids: prior documents' records fail closed", async (id) => {
    const { answerKey, rubric, verify, mutate } = await setup();
    const artifacts = mutate(id, (p) => { const it = (p.items as { stem?: unknown; prompt?: unknown }[])[0]; (it as Record<string, unknown>).version = "9.9.9"; });
    const codes = [...verify(answerKey, { artifacts }), ...verify(rubric, { artifacts })];
    expect(codes.some((c) => c.startsWith("assembly_source_stale:") && c.endsWith(`:${id}`))).toBe(true);
  });
  it("changed spec only (same item, same heading): assembly_spec_changed", async () => {
    const { answerKey, verify, mutate, byId } = await setup();
    const target = answerKey.sections.find((s) => s.source!.resourceId === "g4-frac-obj4-quiz")!;
    const artifacts = mutate("g4-frac-obj4-quiz", (p) => { const spec = (p.specs as { itemId: string; explanation: string | null }[]).find((x) => x.itemId === target.itemId)!; spec.explanation = "Changed scoring explanation."; });
    // Pin the source at its new bytes so ONLY the spec binding can catch it.
    const repinned = edit(answerKey, (s) => s.map((x) => (x.source!.resourceId === "g4-frac-obj4-quiz" ? { ...x, source: { ...x.source!, contentHash: artifacts.find((a) => a.id === "g4-frac-obj4-quiz")!.contentHash } } : x)));
    const codes = verify(repinned, { artifacts });
    expect(codes).toContain(`assembly_spec_changed:${AK}#${target.sectionIndex}:${target.itemId}`);
    expect(codes.some((c) => c.startsWith("assembly_item_changed:"))).toBe(false);
    void byId;
  });
  it("unchanged heading, wrong body: assembly_wrong_body (and the derivation does not reproduce)", async () => {
    const { answerKey, verify, mutate } = await setup();
    const artifacts = mutate(AK, (p) => { (p.sections as { text: string }[])[3].text += " Extra sentence."; });
    const repinned = reseal({ ...answerKey, documentContentHash: artifacts.find((a) => a.id === AK)!.contentHash });
    expect(verify(repinned, { artifacts })).toEqual(expect.arrayContaining([`assembly_wrong_body:${AK}#3`, `assembly_derivation_not_reproducible:${AK}#3`]));
  });
  it("missing, duplicate and extra entries; coverage gaps", async () => {
    const { blueprint, rubric, answerKey, verify } = await setup();
    expect(verify(edit(rubric, (s) => s.slice(1)))).toContain(`assembly_section_missing:${RB}#0`);
    expect(verify(edit(rubric, (s) => [s[0], { ...s[0] }]))).toEqual(expect.arrayContaining([`assembly_section_duplicate:${RB}#0`, `assembly_section_missing:${RB}#1`]));
    expect(verify(edit(rubric, (s) => [...s, { ...s[0], sectionIndex: 9 }]))).toContain(`assembly_section_unknown:${RB}#9`);
    const transfer = rubric.sections.find((s) => s.source!.resourceId === "g4-frac-obj4-transfer")!;
    expect(verifyAssemblyCoverage(blueprint, { answerKey, rubric: edit(rubric, (s) => s.filter((x) => x !== s[transfer.sectionIndex])) }))
      .toContain(`coverage_missing:rubric:g4-frac-obj4-transfer:${transfer.itemId}`);
  });
  it("stale assembly receipt: an AUTHORED section whose request is not among this execution's receipts", async () => {
    const { guide, verify } = await setup();
    expect(verify(edit(guide, (s) => { s[2].requestSha256 = req(999); return s; }))).toContain(`assembly_stale_receipt:${TG}#2`);
    expect(verify(edit(guide, (s) => { s[2].requestSha256 = null; return s; }))).toContain(`assembly_authored_unbound:${TG}#2`);
  });
  it("mixed-run substitution: a section or record from another execution or rules file", async () => {
    const { guide, verify } = await setup();
    expect(verify(edit(guide, (s) => { s[1].executionId = "exec-other"; return s; }))).toContain(`assembly_mixed_run:${TG}#1`);
    expect(verify(guide, { executionId: "exec-other" })).toContain(`assembly_mixed_run:${TG}`);
    expect(verify(guide, { rulesSha256: "8".repeat(64) })).toContain(`assembly_rules_mismatch:${TG}`);
  });
  it("a new record hash alone cannot refresh stale evidence; a DERIVED section may not carry a model request", async () => {
    const { answerKey, verify, mutate } = await setup();
    const artifacts = mutate("g4-frac-obj4-homework", (p) => { (p.items as Record<string, unknown>[])[0].version = "2.0.0"; });
    expect(verify(reseal(answerKey), { artifacts }).length).toBeGreaterThan(0);
    expect(verify({ ...answerKey, sections: answerKey.sections.slice(1) })).toContain(`assembly_record_hash_mismatch:${AK}`);
    expect(verify(edit(answerKey, (s) => { s[0].requestSha256 = req(0); return s; }))).toContain(`assembly_derived_with_request:${AK}#0`);
  });
  it("the optional extension stays unscored: its worked solution is an unscored entry; marking it scored, or unscoring a keyed item, is refused", async () => {
    const { blueprint, answerKey, rubric } = await setup();
    const ext = answerKey.sections.find((s) => s.source!.resourceId === "g4-frac-obj4-extension")!;
    expect(ext.scored).toBe(false);
    const scoredExt = edit(answerKey, (s) => s.map((x) => (x.sectionIndex === ext.sectionIndex ? { ...x, scored: true } : x)));
    expect(verifyAssemblyCoverage(blueprint, { answerKey: scoredExt, rubric })).toContain(`coverage_unscored_task_scored:g4-frac-obj4-extension:${ext.itemId}`);
    const hidden = answerKey.sections.find((s) => s.source!.resourceId === "g4-frac-obj4-quiz")!;
    const unscoredKeyed = edit(answerKey, (s) => s.map((x) => (x.sectionIndex === hidden.sectionIndex ? { ...x, scored: false } : x)));
    expect(verifyAssemblyCoverage(blueprint, { answerKey: unscoredKeyed, rubric })).toEqual(expect.arrayContaining([
      `coverage_missing:answer_key:g4-frac-obj4-quiz:${hidden.itemId}`, `coverage_unscored_entry_not_planned_unscored:g4-frac-obj4-quiz:${hidden.itemId}:scored_item`]));
  });
});

describe("C6 manifest binding of the assembly records", () => {
  const ctx = (records: AssemblyRecord[], receipts: ReadonlySet<string>) => ({ records, executionId: EXEC, rulesSha256: RULES, receipts, answerKeyId: AK, rubricId: RB, expectedRequest: (id: string, index: number) => records.find((r) => r.documentId === id)?.sections[index]?.requestSha256, requiredDocumentIds: [AK, RB, TG] });
  it("bound package verifies; a missing record, a stale binding or an unbound manifest fails closed", async () => {
    const { blueprint, artifacts: refArtifacts, guide, receipts: guideReceipts } = await setup();
    // Atlas M1 review 12-17 item 1: the manifest gate re-derives every DERIVED section with the REAL protected deriver,
    // so the key and rubric records here come from the real derivation (the stand-in records above label reference
    // text DERIVED, which the gate now correctly refuses as not reproducible).
    const authored = { [AK]: req(9001), [RB]: req(9002) } as Record<string, string>;
    const asm = buildProtectedAssembly(blueprint, refArtifacts, { executionId: EXEC, rulesSha256: RULES, authorRequest: (id) => authored[id] ?? null });
    expect(asm.codes).toEqual([]);
    const artifacts = asm.artifacts;
    const answerKey = asm.records.find((r) => r.documentId === AK)!, rubric = asm.records.find((r) => r.documentId === RB)!;
    const receipts = new Set([...guideReceipts, ...Object.values(authored)]);
    const records = [answerKey, rubric, guide];
    const manifest = buildPackageManifest({ blueprint, artifacts, provenance: "FIXTURE", assembly: records });
    expect(verifyPackageManifest(blueprint, artifacts, manifest, ctx(records, receipts)).filter((c) => c.startsWith("assembly_") || c.startsWith("manifest_") || c.startsWith("coverage_"))).toEqual([]);
    expect(verifyPackageManifest(blueprint, artifacts, manifest, ctx([answerKey, guide], receipts))).toEqual(expect.arrayContaining([`assembly_record_missing:${RB}`, `manifest_assembly_extra:${RB}`]));
    const swapped = edit(rubric, (s) => s.map((x) => ({ ...x, provenance: "DERIVED" as const, itemVersion: x.itemVersion + "-x" })));
    expect(verifyPackageManifest(blueprint, artifacts, manifest, ctx([answerKey, swapped, guide], receipts))).toEqual(expect.arrayContaining([`manifest_assembly_stale:${RB}`]));
    const unbound = buildPackageManifest({ blueprint, artifacts, provenance: "FIXTURE" });
    expect(verifyPackageManifest(blueprint, artifacts, unbound, ctx(records, receipts))).toContain("manifest_assembly_unbound");
  });
});
