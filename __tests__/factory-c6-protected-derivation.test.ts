/**
 * T2 AR1 v11 dependency ruling (12-14) §1 and the T1 part of §3: deterministic derivation of protected answer-key and
 * rubric sections from the exact validated items and scoring specs, with DERIVED/AUTHORED provenance. Real factory path
 * (buildGovernedOrder -> runModelFactory on mock transport); FIXTURE content, $0. CoS binds the section records into the
 * C6 trusted assembly record (stale receipt / mixed-run controls live there).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { buildProtectedAssembly, deriveProtectedDocuments, protectedDeriver, renderCanonicalEntry, sectionDigest, type ProtectedDerivationResult } from "@/lib/content-factory/v2/protectedDocuments";
import { verifyAssemblyCoverage, verifyAssemblyRecord } from "@/lib/content-factory/v2/assemblyRecord";
import { checkSubstantiveCompleteness, completenessEvidence } from "@/lib/content-factory/v2/completeness";
import { sealItem } from "@/lib/assessment/v2/hash";
import { protectedStrings } from "@/lib/assessment/v2/projection";
import type { FactoryArtifact } from "@/lib/content-factory/v2/types";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";
import { ar1ReferenceDocuments } from "./fixtures/factory/reference/ar1ReferenceDocuments";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const KEY = "g4-frac-obj4-answer-key", RUBRIC = "g4-frac-obj4-rubric";
const RUN = "model-run-derivation";
const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });

async function reference() {
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-14T00:00:00.000Z",
    complete: mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(), documents: ar1ReferenceDocuments(blueprint) }),
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return proof.result.artifacts as FactoryArtifact[];
}
const clone = <T>(v: T): T => structuredClone(v);
const derive = (artifacts: FactoryArtifact[]) => deriveProtectedDocuments(blueprint, artifacts, { executionId: RUN });
const docOf = (artifacts: FactoryArtifact[], id: string) => artifacts.find((a) => a.id === id)!.payload as { kind: "DOCUMENT"; sections: { heading: string; text: string }[] };
/** What the frozen order's authors can actually supply: the key author sees only the quiz, the rubric author quiz + follow-up. */
function authorsInputsOnly(artifacts: FactoryArtifact[]) {
  const a = clone(artifacts);
  const itemsOf = (rid: string) => new Set((a.find((x) => x.id === rid)!.payload as { items: { itemId: string }[] }).items.map((i) => i.itemId));
  const quiz = itemsOf("g4-frac-obj4-quiz"), followup = itemsOf("g4-frac-obj4-quiz-followup");
  docOf(a, KEY).sections = docOf(a, KEY).sections.filter((s) => quiz.has(s.heading));
  docOf(a, RUBRIC).sections = docOf(a, RUBRIC).sections.filter((s) => quiz.has(s.heading) || followup.has(s.heading));
  return a;
}
type Assess = { items: Record<string, any>[]; specs: Record<string, any>[] };
/** Change one item's protected spec AND reseal the item (a legitimately changed source with an unchanged item id). */
function changeSource(artifacts: FactoryArtifact[], resourceId: string, edit: (spec: Record<string, any>) => void) {
  const a = clone(artifacts);
  const p = a.find((x) => x.id === resourceId)!.payload as unknown as Assess;
  const spec = p.specs[0];
  edit(spec);
  const { itemHash: _h, scoringSpecHash: _s, ...bare } = p.items.find((i) => i.itemId === spec.itemId)!;
  p.items[p.items.findIndex((i) => i.itemId === spec.itemId)] = sealItem(bare as never, spec as never) as never;
  return { artifacts: a, itemId: spec.itemId as string };
}
const codes = (r: ProtectedDerivationResult) => [...r.codes];
/** A real change of the canonical answer, whatever the key kind. */
function changeAnswer(spec: Record<string, any>) {
  const k = spec.key;
  if (k.kind === "NUMERIC") k.key.value += 1;
  else if (k.kind === "SHORT_CONSTRUCTED") k.acceptedAnswers = ["999"];
  else throw new Error(`test_key_kind_unhandled:${k.kind}`);
}

describe("C6 protected derivation (T2 ruling §1, T1 part of §3)", async () => {
  const artifacts = await reference();

  it("positive, fully authored: every item of the package has exactly one AUTHORED entry that agrees with its spec", () => {
    const r = derive(artifacts);
    expect(codes(r)).toEqual([]);
    expect(r.status).toBe("ASSEMBLED");
    expect(r.records).toHaveLength(19);
    expect(r.records.every((x) => x.provenance === "AUTHORED" && x.executionId === RUN)).toBe(true);
    expect(r.records.filter((x) => x.documentKind === "RUBRIC").map((x) => x.itemId).sort()).toEqual(["g4-frac-obj4-quiz-explain-item-1", "g4-frac-obj4-transfer-new-item-1"]);
    for (const rec of r.records) {
      const s = r.documents[rec.documentId].sections.find((x) => x.heading === rec.itemId)!;
      expect(rec.sectionDigest).toBe(sectionDigest(s));
    }
  });

  it("frozen-order inputs: entries the authors could not see are DERIVED from validated specs; complete and A9-covered", () => {
    const r = derive(authorsInputsOnly(artifacts));
    expect(codes(r)).toEqual([]);
    const by = (p: string) => r.records.filter((x) => x.provenance === p).map((x) => x.source.resourceId);
    expect(new Set(by("AUTHORED"))).toEqual(new Set(["g4-frac-obj4-quiz", "g4-frac-obj4-quiz-followup"]));
    expect(new Set(by("DERIVED"))).toEqual(new Set(["g4-frac-obj4-classwork", "g4-frac-obj4-homework", "g4-frac-obj4-retention", "g4-frac-obj4-transfer", "g4-frac-obj4-extension"]));
    expect(r.records).toHaveLength(19);
    const known = new Map(blueprint.resources.map((x) => [x.id, { kind: x.kind, version: "1.0.0" }]));
    for (const id of [KEY, RUBRIC]) {
      expect(completenessEvidence(checkSubstantiveCompleteness({ resourceId: id, payload: r.documents[id], knownIds: known } as never))).toEqual({ complete: true, codes: [] });
      // A9: every item of the right kind has its heading.
      expect(r.documents[id].sections.filter((s) => r.records.some((x) => x.itemId === s.heading)).length).toBe(r.records.filter((x) => x.documentId === id).length);
    }
    // The optional extension stays unscored even with a worked solution.
    const ext = r.records.find((x) => x.source.resourceId === "g4-frac-obj4-extension")!;
    expect(ext.scoring).toBe("NOT_SCORED");
    expect(r.documents[KEY].sections.find((s) => s.heading === ext.itemId)!.text).toContain("NOT SCORED");
  });

  it("derived entries reproduce byte-for-byte and receipts carry no protected text", () => {
    const a = derive(authorsInputsOnly(artifacts)), b = derive(authorsInputsOnly(artifacts));
    expect(a).toEqual(b);
    const secrets = artifacts.flatMap((x) => x.payload.kind === "ASSESSMENT" ? protectedStrings(x.payload.items, x.payload.specs) : []).filter((s) => s.length >= 6);
    const receipts = JSON.stringify(a.records);
    expect(secrets.length).toBeGreaterThan(0);
    expect(secrets.filter((s) => receipts.includes(s))).toEqual([]);
  });

  it("§3: each of the four untracked sources changed separately (unchanged item id, prior documents retained) fails closed", () => {
    const cases: [string, (s: Record<string, any>) => void][] = [
      ["g4-frac-obj4-classwork", changeAnswer],
      ["g4-frac-obj4-homework", changeAnswer],
      ["g4-frac-obj4-retention", changeAnswer],
      ["g4-frac-obj4-transfer", (s) => { s.key.rubric.criteria[0].title = "Reasons with a number line"; s.key.rubric.criteria[0].criterionId = "renamed-criterion"; }],
    ];
    for (const [rid, edit] of cases) {
      const { artifacts: changed, itemId } = changeSource(artifacts, rid, edit);
      const r = derive(changed);
      expect(r.status, rid).toBe("REFUSED");
      expect(codes(r).some((c) => c.startsWith(`protected_authored_conflict:`) && c.includes(`:${itemId}:`)), `${rid}: ${codes(r).join(",")}`).toBe(true);
      expect(r.records).toEqual([]);
      // After trusted regeneration (the stale authored entry removed), only the corrected package passes, as DERIVED.
      const regenerated = clone(changed);
      for (const id of [KEY, RUBRIC]) docOf(regenerated, id).sections = docOf(regenerated, id).sections.filter((s) => s.heading !== itemId);
      const ok = derive(regenerated);
      expect(codes(ok), rid).toEqual([]);
      expect(ok.records.find((x) => x.itemId === itemId)!.provenance).toBe("DERIVED");
    }
  });

  it("§3: a changed spec without a resealed item is refused (spec hash bound to the item)", () => {
    const a = clone(artifacts);
    const p = a.find((x) => x.id === "g4-frac-obj4-classwork")!.payload as unknown as Assess;
    changeAnswer(p.specs[0]);
    expect(codes(derive(a))).toEqual([`protected_spec_hash_mismatch:${p.specs[0].itemId}`]);
  });

  it("§3: unchanged heading with a wrong body, a conflicting explicit claim, a missing criterion are refused, never repaired", () => {
    const quizItems = (artifacts.find((x) => x.id === "g4-frac-obj4-quiz")!.payload as unknown as Assess).items.map((i) => i.itemId as string);
    const wrongBody = clone(artifacts);
    const [first, second] = quizItems.filter((id) => docOf(wrongBody, KEY).sections.some((s) => s.heading === id)).slice(-2);
    const s1 = docOf(wrongBody, KEY).sections.find((s) => s.heading === first)!, s2 = docOf(wrongBody, KEY).sections.find((s) => s.heading === second)!;
    [s1.text, s2.text] = [s2.text, s1.text];
    const r1 = derive(wrongBody);
    expect(r1.status).toBe("REFUSED");
    expect(codes(r1).some((c) => c.includes(`:${first}:`))).toBe(true);

    const claim = clone(artifacts);
    const target = docOf(claim, KEY).sections.find((s) => s.heading === first)!;
    target.text = `${target.text} Correct answer: 999.`;
    expect(codes(derive(claim))).toEqual([`protected_authored_conflict:${KEY}:${first}:claim_conflicts_with_spec`]);

    const rubric = clone(artifacts);
    const entry = docOf(rubric, RUBRIC).sections[0];
    const spec = artifacts.flatMap((x) => x.payload.kind === "ASSESSMENT" ? x.payload.specs : []).find((s) => s.itemId === entry.heading)!;
    const title = (spec.key as unknown as { rubric: { criteria: { title: string }[] } }).rubric.criteria[0].title;
    entry.text = entry.text.split(title).join("a different criterion");
    expect(codes(derive(rubric)).some((c) => c.startsWith(`protected_authored_conflict:${RUBRIC}:${entry.heading}:fact_missing_0`))).toBe(true);
  });

  it("T2 M1 REVISE P1: an extra accepted value or extra full credit in a real authored key entry is refused through the derivation", () => {
    const specs = artifacts.flatMap((x) => x.payload.kind === "ASSESSMENT" ? x.payload.specs : []);
    const keyed = docOf(artifacts, KEY).sections.map((s) => ({ s, spec: specs.find((p) => p.itemId === s.heading)! }))
      .find(({ spec }) => spec?.key.kind === "NUMERIC")!;
    expect(keyed, "the reference key has a NUMERIC entry").toBeTruthy();
    const value = (keyed.spec.key as unknown as { key: { value: number } }).key.value;
    for (const [label, extra, problem] of [
      ["alternative", `Correct answer: ${value} or ${value + 1}.`, "claim_conflicts_with_spec"],
      ["extra full credit", `Award full credit for ${value + 1}.`, "claim_conflicts_with_spec"],
      // Atlas/T2 M1 REVISE 12-18 on 307fc69f: a response equal to a score value, and equivalence, credit too.
      ["score-valued alternative", `Correct answer: ${value} or ${value === 1 ? 0 : 1}.`, "claim_conflicts_with_spec"],
      ["score-valued full credit", `Award full credit for ${value === 1 ? 0 : 1}.`, "claim_conflicts_with_spec"],
      ["score-valued accept", `Accept ${value === 1 ? 0 : 1}.`, "claim_conflicts_with_spec"],
      ["equivalence", `Treat ${value + 2} the same as ${value}.`, "claim_conflicts_with_spec"],
    ] as const) {
      const edited = clone(artifacts);
      const entry = docOf(edited, KEY).sections.find((x) => x.heading === keyed.s.heading)!;
      entry.text = `${entry.text}\n${extra}`;
      const r = derive(edited);
      expect(r.status, label).toBe("REFUSED");
      expect(r.records, label).toEqual([]);
      expect(codes(r), label).toContain(`protected_authored_conflict:${KEY}:${keyed.s.heading}:${problem}`);
    }
    // positive control on the same entry: refusing a wrong value keeps the entry valid
    const ok = clone(artifacts);
    const okEntry = docOf(ok, KEY).sections.find((x) => x.heading === keyed.s.heading)!;
    okEntry.text = `${okEntry.text}\nDo not accept ${value + 1}.`;
    expect(codes(derive(ok))).toEqual([]);
  });

  it("§3: duplicate and extra (wrong-document) authored entries are refused", () => {
    const dup = clone(artifacts);
    docOf(dup, KEY).sections.push(clone(docOf(dup, KEY).sections[0]));
    expect(codes(derive(dup))).toEqual([`protected_section_duplicate:${KEY}:${docOf(dup, KEY).sections[0].heading}`]);
    const extra = clone(artifacts);
    const rubricEntry = docOf(extra, RUBRIC).sections[0];
    docOf(extra, KEY).sections.push(clone(rubricEntry)); // a rubric item listed in the answer key
    expect(codes(derive(extra))).toEqual([`protected_section_extra:${KEY}:${rubricEntry.heading}`]);
  });

  it("the canonical renderer states every fact its own validator requires (derived entries always agree)", () => {
    for (const x of artifacts) {
      if (x.payload.kind !== "ASSESSMENT") continue;
      for (const spec of x.payload.specs) {
        const item = x.payload.items.find((i) => i.itemId === spec.itemId)!;
        const entry = renderCanonicalEntry(item, spec, "KEYED");
        const docs = clone(artifacts);
        for (const id of [KEY, RUBRIC]) docOf(docs, id).sections = docOf(docs, id).sections.map((s) => s.heading === item.itemId ? entry : s);
        expect(codes(derive(docs)), item.itemId).toEqual([]);
      }
    }
  });

  describe("C6 trusted assembly record (CoS assemblyRecord.ts) built from the derivation", () => {
    const RULES = "a".repeat(64), REQ = { [KEY]: "b".repeat(64), [RUBRIC]: "c".repeat(64) } as Record<string, string>;
    const receipts = new Set(Object.values(REQ));
    const build = (a: FactoryArtifact[]) => buildProtectedAssembly(blueprint, a, { executionId: RUN, rulesSha256: RULES, authorRequest: (id) => REQ[id] ?? null });
    const verify = (asm: ReturnType<typeof build>) => asm.records.flatMap((record) => verifyAssemblyRecord({ blueprint, artifacts: asm.artifacts, record, executionId: RUN,
      rulesSha256: RULES, receipts, derive: protectedDeriver(blueprint) }));
    const coverage = (asm: ReturnType<typeof build>) => verifyAssemblyCoverage(blueprint, { answerKey: asm.records.find((r) => r.documentId === KEY)!, rubric: asm.records.find((r) => r.documentId === RUBRIC)! });

    it("frozen-order inputs: records verify (DERIVED reproduce, AUTHORED bound to receipts) and coverage is exact", () => {
      const asm = build(authorsInputsOnly(artifacts));
      expect(asm.codes).toEqual([]);
      expect(asm.records.map((r) => r.documentId).sort()).toEqual([KEY, RUBRIC]);
      expect(verify(asm)).toEqual([]);
      expect(coverage(asm)).toEqual([]);
      const ext = asm.records.flatMap((r) => r.sections).find((x) => x.source?.resourceId === "g4-frac-obj4-extension")!;
      expect([ext.scored, ext.provenance, ext.requestSha256]).toEqual([false, "DERIVED", null]);
    });
    it("a derived section edited after assembly is caught (wrong body / not reproducible); a mixed run is caught", () => {
      const asm = build(authorsInputsOnly(artifacts));
      const tampered = clone(asm.artifacts) as FactoryArtifact[];
      const doc = docOf(tampered, KEY);
      const i = asm.records.find((r) => r.documentId === KEY)!.sections.findIndex((x) => x.provenance === "DERIVED");
      doc.sections[i] = { ...doc.sections[i], text: doc.sections[i].text.replace(/Correct answer: [^.]+\./, "Correct answer: 999.") };
      const f = asm.records.flatMap((record) => verifyAssemblyRecord({ blueprint, artifacts: tampered, record, executionId: RUN, rulesSha256: RULES, receipts, derive: protectedDeriver(blueprint) }));
      expect(f).toContain(`assembly_wrong_body:${KEY}#${i}`);
      expect(asm.records.flatMap((record) => verifyAssemblyRecord({ blueprint, artifacts: asm.artifacts, record, executionId: "model-other-run", rulesSha256: RULES, receipts })).some((c) => c.startsWith("assembly_mixed_run:"))).toBe(true);
    });
    it("an authored document without a gate receipt is unbound; a refused derivation yields no records", () => {
      const asm = buildProtectedAssembly(blueprint, authorsInputsOnly(artifacts), { executionId: RUN, rulesSha256: RULES, authorRequest: () => null });
      expect(verify(asm).some((c) => c.startsWith("assembly_authored_unbound:"))).toBe(true);
      const { artifacts: changed } = changeSource(artifacts, "g4-frac-obj4-classwork", changeAnswer);
      const refused = build(changed);
      expect([refused.status, refused.records.length]).toEqual(["REFUSED", 0]);
    });
  });
});
