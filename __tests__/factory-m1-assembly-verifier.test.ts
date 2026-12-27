/**
 * Atlas M1 technical review 12-17 item 1 / T2 M1 REVISE P1 (CoS + T1 assembly): the independent reproduction check for
 * DERIVED sections was optional. assemblyRecord re-derived only when handed a function and packageManifest passed
 * none, so a derived answer-key section edited AFTER assembly, with the record's own digests recomputed to match, was
 * accepted by the production gate. Now: verifyPackageManifest always supplies the deterministic protected deriver, and
 * verifyAssemblyRecord fails closed (assembly_derivation_verifier_missing) on any DERIVED section verified without one.
 * Real factory path on mock transport (FIXTURE content, $0), the same reference package as the C6 tests.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES, digest } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { buildProtectedAssembly, protectedDeriver } from "@/lib/content-factory/v2/protectedDocuments";
import { sectionDigest, verifyAssemblyRecord, type AssemblyRecord } from "@/lib/content-factory/v2/assemblyRecord";
import { artifactHash } from "@/lib/content-factory/v2/quality";
import { buildPackageManifest, verifyPackageManifest } from "@/lib/content-factory/v2/packageManifest";
import type { FactoryArtifact } from "@/lib/content-factory/v2/types";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";
import { ar1ReferenceDocuments } from "./fixtures/factory/reference/ar1ReferenceDocuments";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const KEY = "g4-frac-obj4-answer-key", RUBRIC = "g4-frac-obj4-rubric";
const RUN = "model-run-verifier", RULES = "a".repeat(64);
const REQ = { [KEY]: "b".repeat(64), [RUBRIC]: "c".repeat(64) } as Record<string, string>;
const receipts = new Set(Object.values(REQ));
const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
const clone = <T>(v: T): T => structuredClone(v);
type Doc = { kind: "DOCUMENT"; sections: { heading: string; text: string }[] };
const docOf = (a: FactoryArtifact[], id: string) => a.find((x) => x.id === id)!.payload as Doc;

async function reference(): Promise<FactoryArtifact[]> {
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-14T00:00:00.000Z",
    complete: mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(), documents: ar1ReferenceDocuments(blueprint) }),
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  const a = clone(proof.result.artifacts as FactoryArtifact[]);
  // What the frozen order's authors can supply (as in the C6 derivation tests).
  const itemsOf = (rid: string) => new Set((a.find((x) => x.id === rid)!.payload as { items: { itemId: string }[] }).items.map((i) => i.itemId));
  const quiz = itemsOf("g4-frac-obj4-quiz"), followup = itemsOf("g4-frac-obj4-quiz-followup");
  docOf(a, KEY).sections = docOf(a, KEY).sections.filter((s) => quiz.has(s.heading));
  docOf(a, RUBRIC).sections = docOf(a, RUBRIC).sections.filter((s) => quiz.has(s.heading) || followup.has(s.heading));
  return a;
}

/** Edit one DERIVED key section and re-seal the record so every self-consistency digest still matches. */
function forgeDerivedEdit(asm: { artifacts: readonly FactoryArtifact[]; records: readonly AssemblyRecord[] }) {
  const artifacts = clone(asm.artifacts) as FactoryArtifact[];
  const records = clone(asm.records) as AssemblyRecord[];
  const record = records.find((r) => r.documentId === KEY)!;
  const i = record.sections.findIndex((s) => s.provenance === "DERIVED");
  const doc = docOf(artifacts, KEY);
  doc.sections[i] = { ...doc.sections[i], text: doc.sections[i].text.replace(/Correct answer: [^.]+\./, "Correct answer: 999.") };
  const pos = artifacts.findIndex((a) => a.id === KEY);
  const { contentHash: _prior, ...artifact } = artifacts[pos];
  const contentHash = artifactHash(artifact);
  artifacts[pos] = { ...artifact, contentHash };
  record.documentContentHash = contentHash;
  record.sections[i] = { ...record.sections[i], sectionDigest: sectionDigest(doc.sections[i] as never) };
  const { recordHash: _old, ...body } = record;
  record.recordHash = digest("factory-assembly-record", body);
  return { artifacts, records, at: `${KEY}#${i}`, changed: doc.sections[i].text !== docOf(asm.artifacts as FactoryArtifact[], KEY).sections[i].text };
}

const context = (records: readonly AssemblyRecord[]) => ({ records, executionId: RUN, rulesSha256: RULES, receipts, answerKeyId: KEY, rubricId: RUBRIC, expectedRequest: (id: string) => REQ[id], requiredDocumentIds: [KEY, RUBRIC] });

describe("M1 assembly verifier is mandatory for DERIVED sections", () => {
  it("the production manifest gate catches a re-sealed edit of a derived section (not reproducible)", async () => {
    const asm = buildProtectedAssembly(blueprint, await reference(), { executionId: RUN, rulesSha256: RULES, authorRequest: (id) => REQ[id] ?? null });
    expect(asm.codes).toEqual([]);
    const baseline = verifyPackageManifest(blueprint, asm.artifacts, undefined, context(asm.records));
    expect(baseline.filter((c) => c.startsWith("assembly_"))).toEqual([]);

    const forged = forgeDerivedEdit(asm);
    expect(forged.changed).toBe(true);
    // The forgery defeats every self-consistency check: without re-derivation nothing assembly-level would flag it.
    const selfConsistent = forged.records.flatMap((record) => verifyAssemblyRecord({ blueprint, artifacts: forged.artifacts, record, executionId: RUN, rulesSha256: RULES, receipts, derive: () => ({ heading: "", text: "" }) }))
      .filter((c) => !c.startsWith("assembly_derivation_not_reproducible"));
    expect(selfConsistent.filter((c) => c.startsWith("assembly_"))).toEqual([]);

    const rebuilt = buildPackageManifest({ blueprint, artifacts: forged.artifacts, assembly: forged.records, provenance: "FIXTURE" });
    const codes = verifyPackageManifest(blueprint, forged.artifacts, rebuilt, context(forged.records));
    expect(codes).toContain(`assembly_derivation_not_reproducible:${forged.at}`);
  });

  it("verifying a DERIVED section without a deriver fails closed instead of skipping reproduction", async () => {
    const asm = buildProtectedAssembly(blueprint, await reference(), { executionId: RUN, rulesSha256: RULES, authorRequest: (id) => REQ[id] ?? null });
    const record = asm.records.find((r) => r.documentId === KEY)!;
    const derivedAt = record.sections.filter((s) => s.provenance === "DERIVED").map((s) => `${KEY}#${s.sectionIndex}`);
    expect(derivedAt.length).toBeGreaterThan(0);
    const codes = verifyAssemblyRecord({ blueprint, artifacts: asm.artifacts, record, executionId: RUN, rulesSha256: RULES, receipts });
    for (const at of derivedAt) expect(codes).toContain(`assembly_derivation_verifier_missing:${at}`);
    // With the real deriver the same untouched record is clean.
    expect(verifyAssemblyRecord({ blueprint, artifacts: asm.artifacts, record, executionId: RUN, rulesSha256: RULES, receipts, derive: protectedDeriver(blueprint) })).toEqual([]);
  });

  it("refuses swapped valid dispatches even after rebuilding both records and the manifest", async () => {
    const asm = buildProtectedAssembly(blueprint, await reference(), { executionId: RUN, rulesSha256: RULES, authorRequest: (id) => REQ[id] ?? null });
    const records = asm.records.map(({ recordHash: _old, ...record }) => {
      const section = record.sections.find((s) => s.provenance === "AUTHORED")!;
      section.requestSha256 = REQ[record.documentId === KEY ? RUBRIC : KEY];
      return { ...record, recordHash: digest("factory-assembly-record", record) };
    });
    const manifest = buildPackageManifest({ blueprint, artifacts: asm.artifacts, assembly: records, provenance: "FIXTURE" });
    const codes = verifyPackageManifest(blueprint, asm.artifacts, manifest, context(records));
    expect(codes.filter((c) => c.startsWith("assembly_receipt_unit_mismatch"))).toHaveLength(2);
    expect(codes.some((c) => c.startsWith("assembly_record_hash_mismatch"))).toBe(false);
  });

  it("WIRING: verifyPackageManifest passes the protected deriver to every record check", () => {
    const src = readFileSync("lib/content-factory/v2/packageManifest.ts", "utf8");
    expect(src).toMatch(/verifyAssemblyRecord\(\{[^}]*derive:\s*protectedDeriver\(blueprint\)/);
  });
});
