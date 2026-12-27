/**
 * C6 wiring in runModelFactory (T1 owns the call site; CoS 12-14 points 1-3). Real factory path on mock transport,
 * FIXTURE content, $0: the executor completes the answer key and rubric from validated specs, the run builds the trusted
 * assembly records of AK, RB and the teacher guide, gates them with verifyPackageManifest and binds them in the manifest.
 */
import { readFileSync } from "node:fs";
import * as assembly from "@/lib/content-factory/v2/packageAssembly";
import { artifactHash } from "@/lib/content-factory/v2/quality";
import { describe, expect, it, vi } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory, scopeToDocument } from "@/lib/content-factory/v2/modelExecutors";
import { teacherGuideSectionMeta } from "@/lib/content-factory/v2/packageAssembly";
import { buildAssemblyRecord, verifyAssemblyRecord } from "@/lib/content-factory/v2/assemblyRecord";
import { verifyPackageManifest } from "@/lib/content-factory/v2/packageManifest";
import { protectedDeriver } from "@/lib/content-factory/v2/protectedDocuments";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";
import { ar1ReferenceDocuments } from "./fixtures/factory/reference/ar1ReferenceDocuments";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const KEY = "g4-frac-obj4-answer-key", RUBRIC = "g4-frac-obj4-rubric", GUIDE = "g4-frac-obj4-teacher-guide";
const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
type Doc = { sections: { heading: string; text: string }[] };
const itemsOf = (rid: string) => blueprint.assessmentPlan.filter((t) => t.resourceId === rid).flatMap((t) => t.itemIds);

/** Reference documents, optionally edited; `fail(unit, attempt)` refuses a dispatch as malformed JSON. */
async function run(opts: { coachQuiz?: boolean; quizError?: { correction: string; ask: string }; edit?: (docs: Record<string, Doc>) => void; fail?: (unit: string, attempt: number) => boolean } = {}) {
  const documents = ar1ReferenceDocuments(blueprint) as Record<string, Doc>;
  opts.edit?.(documents);
  const fixture = mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(), documents }) as (r: unknown) => Promise<unknown>;
  const complete = (async (req: { provider: keyof typeof PINNED_MODELS; messages: { content: unknown }[] }) => {
    const body = req.messages.map((m) => String(m.content)).join("\n");
    const unit = /CONTRACT \S+ for resource (\S+) \(/.exec(body)?.[1];
    const attempt = unit ? (JSON.parse(body.slice(body.lastIndexOf("INPUT: ") + 7)) as { attempt: number }).attempt : 0;
    if (unit && opts.fail?.(unit, attempt)) return { content: "not json", model: PINNED_MODELS[req.provider].model, tier: "smart", inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0, latencyMs: 1 };
    const reply = await fixture(req) as { content: string };
    if (opts.quizError && reply.content.includes('"sectionId":"quiz-part-a"')) {
      const phase = JSON.parse(reply.content);
      if (phase.sectionId === "quiz-part-a" && phase.errors?.length) {
        phase.errors[0].correction = opts.quizError.correction;
        phase.errors[0].recheck.ask = opts.quizError.ask;
        return { ...reply, content: JSON.stringify(phase) };
      }
    }
    if (opts.coachQuiz && reply.content.includes('"sectionId":"quiz-part-a"')) {
      const phase = JSON.parse(reply.content);
      if (phase.sectionId === "quiz-part-a") {
        phase.script.find((line: { kind: string }) => line.kind === "LEARNERS_DO").text = "Divide into equal groups using the denominator.";
        return { ...reply, content: JSON.stringify(phase) };
      }
    }
    return reply;
  }) as never;
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  return runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-14T00:00:00.000Z", complete,
    budget: { usd: 25, tokens: 6_000_000, calls: 39, maxOutputTokens: 8000 } });
}
/** What the frozen order's authors can supply: the key author sees only the quiz, the rubric author quiz + follow-up. */
const frozenInputsOnly = (docs: Record<string, Doc>) => {
  const quiz = new Set(itemsOf("g4-frac-obj4-quiz")), followup = new Set(itemsOf("g4-frac-obj4-quiz-followup"));
  docs[KEY].sections = docs[KEY].sections.filter((s) => quiz.has(s.heading));
  docs[RUBRIC].sections = docs[RUBRIC].sections.filter((s) => quiz.has(s.heading) || followup.has(s.heading));
};
const contextOf = (proof: Awaited<ReturnType<typeof run>>) => ({ records: [...proof.packageAssembly.records], executionId: proof.runId,
  rulesSha256: proof.orderRules!.sha256, receipts: new Set(proof.receipts.map((r) => r.requestHash)), answerKeyId: KEY, rubricId: RUBRIC, expectedRequest: (id: string, index: number) => proof.packageAssembly.records.find((r) => r.documentId === id)?.sections[index]?.requestSha256, requiredDocumentIds: [KEY, RUBRIC, GUIDE] });

describe("C6 wiring: runModelFactory binds AK, RB and TG records and gates them", async () => {
  const frozen = await run({ edit: frozenInputsOnly });
  it("withholds a coached quiz guide before rendering or binding any records", async () => {
    const r = await run({ edit: frozenInputsOnly, coachQuiz: true });
    expect(r.teacherGuides[0]).toMatchObject({ status: "REFER", sectionReceipts: [] });
    expect(r.teacherGuides[0].codes.join(" ")).toContain("tg_c5_REFER_SEQUENCE_INVALID");
    expect(r.liveEligible).toBe(false);
    expect(r.packageAssembly.records).toEqual([]);
    expect(r.packageAssembly.manifest.resources.some(x => x.outcome === "COMPLETE")).toBe(false);
  });

  it("Atlas 12-20: a coached likely-error correction or recheck in the quiz phase is withheld before rendering; a neutral one binds", async () => {
    for (const quizError of [
      { correction: "Remind them the denominator counts all the parts.", ask: "Have you checked your answer?" },
      { correction: "Ask them to look again at their work.", ask: "What is 3/4 of 8?" },
    ]) {
      const r = await run({ edit: frozenInputsOnly, quizError });
      expect(r.teacherGuides[0], quizError.correction).toMatchObject({ status: "REFER", sectionReceipts: [] });
      expect(r.teacherGuides[0].codes.join(" ")).toMatch(/tg_c5_REFER_SEQUENCE_INVALID:guide\.phases\[\d+\]\.errors\[0\]\.(correction|recheck\.ask)/);
      expect(r.liveEligible).toBe(false);
      expect(r.packageAssembly.records).toEqual([]);
      expect(r.packageAssembly.manifest.resources.some((x) => x.outcome === "COMPLETE")).toBe(false);
    }
    const neutral = await run({ edit: frozenInputsOnly, quizError: { correction: "Ask the learner to read the question again aloud.", ask: "Have you answered every part?" } });
    expect(neutral.teacherGuides[0].status).toBe("ASSEMBLED");
    expect(neutral.packageAssembly.status).toBe("BOUND");
  });
  it("frozen-order inputs: BOUND; three verified records; DERIVED entries for the untracked sources; manifest bound", () => {
    const a = frozen.packageAssembly;
    expect(a.codes).toEqual([]);
    expect(a.status).toBe("BOUND");
    expect(a.records.map((r) => r.documentId).sort()).toEqual([KEY, GUIDE, RUBRIC].sort());
    const ctx = contextOf(frozen);
    expect(verifyPackageManifest(blueprint, frozen.result.artifacts, a.manifest, ctx)).toEqual([]);
    for (const record of a.records) expect(verifyAssemblyRecord({ blueprint, artifacts: frozen.result.artifacts, record, executionId: frozen.runId, rulesSha256: ctx.rulesSha256,
      receipts: ctx.receipts, derive: protectedDeriver(blueprint) })).toEqual([]);
    const sections = a.records.flatMap((r) => r.sections);
    expect(new Set(sections.filter((s) => s.provenance === "DERIVED").map((s) => s.source!.resourceId)))
      .toEqual(new Set(["g4-frac-obj4-classwork", "g4-frac-obj4-homework", "g4-frac-obj4-retention", "g4-frac-obj4-transfer", "g4-frac-obj4-extension"]));
    expect(sections.find((s) => s.source?.resourceId === "g4-frac-obj4-extension")!.scored).toBe(false);
    expect((a.manifest as { assembly?: unknown[] }).assembly).toHaveLength(3);
    expect(frozen.proofHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("CoS (1): every rendered guide section binds exactly one retained unit; a section without a unit is refused", () => {
    const tg = frozen.packageAssembly.records.find((r) => r.documentId === GUIDE)!;
    const unitHashes = new Set(frozen.teacherGuides[0].sectionReceipts.map((s) => s.requestSha256));
    expect(tg.sections.every((s) => s.provenance === "AUTHORED" && s.requestSha256 !== null && unitHashes.has(s.requestSha256))).toBe(true);
    expect(tg.sections.length).toBeGreaterThan(6); // more rendered sections than units: each maps to one unit
    const doc = frozen.result.artifacts.find((a) => a.id === GUIDE)!;
    const receipts = frozen.teacherGuides[0].sectionReceipts;
    const units = (doc.payload as Doc).sections.map((s) => (s.heading.startsWith("Phase: ") ? s.heading.slice(7) : "teacher-support"));
    expect(teacherGuideSectionMeta(doc, { guideId: GUIDE, renderedUnits: units, sectionReceipts: receipts }, frozen.runId).codes).toEqual([]);
    const orphan = [...units]; orphan[2] = "no-such-unit";
    expect(teacherGuideSectionMeta(doc, { guideId: GUIDE, renderedUnits: orphan, sectionReceipts: receipts }, frozen.runId).codes).toEqual([`tg_record_section_unbound:${GUIDE}#2`]);
    expect(teacherGuideSectionMeta(doc, { guideId: GUIDE, renderedUnits: units.slice(1), sectionReceipts: receipts }, frozen.runId).codes[0]).toMatch(/^tg_record_units_mismatch:/);
  });

  it("CoS (2): a retried answer key binds its final accepted request; the superseded attempt's hash is a stale receipt", async () => {
    const proof = await run({ edit: frozenInputsOnly, fail: (unit, attempt) => unit === KEY && attempt === 1 });
    expect(proof.packageAssembly.codes).toEqual([]);
    const ak = proof.packageAssembly.records.find((r) => r.documentId === KEY)!;
    const keyRequests = proof.receipts.filter((r) => r.promptKey === "factory.v2.project_practical_designer").map((r) => r.requestHash);
    const authored = ak.sections.find((s) => s.provenance === "AUTHORED")!.requestSha256!;
    const superseded = keyRequests.find((h) => h !== authored && !proof.packageAssembly.records.some((r) => r.sections.some((s) => s.requestSha256 === h)))!;
    expect(superseded).toBeDefined();
    const doc = proof.result.artifacts.find((a) => a.id === KEY)!;
    const forged = buildAssemblyRecord({ document: doc, executionId: proof.runId, rulesSha256: proof.orderRules!.sha256,
      sections: ak.sections.map(({ documentId: _d, executionId: _e, sectionDigest: _s, heading: _h, sectionIndex: _i, ...m }) => ({ ...m, requestSha256: m.provenance === "AUTHORED" ? superseded : null })) });
    const receipts = new Set(proof.receipts.map((r) => r.requestHash).filter((h) => h !== superseded)); // dispatched minus superseded
    expect(verifyAssemblyRecord({ blueprint, artifacts: proof.result.artifacts, record: forged, executionId: proof.runId, rulesSha256: proof.orderRules!.sha256, receipts })
      .some((c) => c.startsWith("assembly_stale_receipt:"))).toBe(true);
  });

  it("CoS (3): a conflicting authored key refuses at the executor; no records, nothing COMPLETE, codes reported", async () => {
    const quizItem = itemsOf("g4-frac-obj4-quiz")[0];
    const proof = await run({ edit: (docs) => { frozenInputsOnly(docs); const s = docs[KEY].sections.find((x) => x.heading === quizItem)!; s.text = `${s.text} Correct answer: 999.`; } });
    expect(proof.result.status).toBe("FAILED");
    expect(proof.result.events.some((e) => (e.error ?? "").includes(`protected_authored_conflict@${quizItem}@claim_conflicts_with_spec:${KEY}`))).toBe(true);
    const a = proof.packageAssembly;
    expect(a.status).toBe("REFUSED");
    expect(a.records).toEqual([]);
    expect((a.manifest as { assembly?: unknown }).assembly).toBeUndefined();
    expect(a.manifest.resources.filter((r) => r.outcome === "COMPLETE")).toEqual([]);
    expect(a.codes).toContain(`assembly_document_not_generated:${KEY}`);
  });

  it("CoS (b): manifest provenance is required - omitting it throws before any call (no default)", async () => {
    let calls = 0;
    const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, "anthropic"])) as never;
    const input = { blueprint, roleProviders, recordedAt: "2026-12-14T00:00:00.000Z", budget: { usd: 25, tokens: 6_000_000, calls: 39, maxOutputTokens: 8000 },
      complete: (async () => { calls++; throw new Error("unreachable"); }) as never };
    await expect(runModelFactory(input)).rejects.toThrow("factory_manifest_provenance_required");
    await expect(runModelFactory({ ...input, manifestProvenance: "LIVE" as never })).rejects.toThrow("factory_manifest_provenance_required");
    expect(calls).toBe(0);
  });
  it("derivation codes are re-scoped to the document that can fix them; source problems stay unassignable", () => {
    expect(scopeToDocument(`protected_authored_conflict:${KEY}:item-1:fact_missing_0`, [KEY, RUBRIC])).toBe(`protected_authored_conflict@item-1@fact_missing_0:${KEY}`);
    expect(scopeToDocument(`protected_document_audience:${RUBRIC}`, [KEY, RUBRIC])).toBe(`protected_document_audience:${RUBRIC}`);
    expect(scopeToDocument("protected_spec_hash_mismatch:item-1", [KEY, RUBRIC])).toBe("protected_spec_hash_mismatch:item-1");
  });
});

it.each(["receipt", "derived"])("model execution refuses a %s substitution before both assembly gates", async (mode) => {
  const assemble = assembly.assemblePackage;
  const spy = vi.spyOn(assembly, "assemblePackage").mockImplementationOnce((input) => {
    if (mode === "receipt") {
      const requests = input.documentRequests;
      return assemble({ ...input, documentRequests: { ...requests, [KEY]: requests[RUBRIC], [RUBRIC]: requests[KEY] } });
    }
    const artifacts = structuredClone([...input.artifacts]);
    const index = artifacts.findIndex((a) => a.id === KEY);
    const { contentHash: _old, ...body } = artifacts[index];
    const derived = input.derivation.find((d) => d.documentId === KEY && d.provenance === "DERIVED")!;
    const section = (body.payload as Doc).sections.find((s) => s.heading === derived.itemId)!;
    section.text += " Contradictory value.";
    artifacts[index] = { ...body, contentHash: artifactHash(body) };
    return assemble({ ...input, artifacts });
  });
  try {
    const proof = await run({ edit: frozenInputsOnly });
    const a = proof.packageAssembly;
    expect(a.codes.some((code) => code.startsWith(mode === "receipt" ? "assembly_receipt_unit_mismatch" : "assembly_derivation_not_reproducible"))).toBe(true);
    expect(a.status).toBe("REFUSED");
    expect(a.records).toEqual([]);
    expect(a.manifest.resources.some((r) => r.outcome === "COMPLETE")).toBe(false);
    expect(proof.liveEligible).toBe(false);
  } finally {
    spy.mockRestore();
  }
});
