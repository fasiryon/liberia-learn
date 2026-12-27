/**
 * Package assembly at the end of a model run (T1 wiring, CoS 12-14: T1 owns the call site end to end, CoS owns the
 * verifier). Builds the C6 trusted assembly record of every planned teacher-facing document (answer key, rubric,
 * teacher guide), runs CoS's verifyPackageManifest gate with them, and builds the package manifest.
 *
 * Fail-closed rules (CoS 12-14):
 * 1. Every rendered teacher-guide section maps to exactly one retained unit and binds that unit's request; a section
 *    without a unit is refused.
 * 2. AUTHORED sections bind the FINAL accepted request; the receipts the verifier accepts are this execution's
 *    dispatched requests minus superseded attempts, so a retried attempt's hash fails as assembly_stale_receipt.
 * 3. Any refusal: no records at all (never partial), nothing COMPLETE, codes reported.
 * A resource is COMPLETE only when the gate is empty, the package check passed and its own completeness evidence passes.
 */
import type { UnitBlueprint } from "./blueprint";
import type { DocumentCandidate, FactoryArtifact } from "./types";
import { buildAssemblyRecord, type AssemblyRecord } from "./assemblyRecord";
import { buildPackageManifest, verifyPackageManifest, type Provenance } from "./packageManifest";
import { completenessCallback, packageVerdict } from "./resourceCompleteness";
import type { LessonRequirements } from "./packageCompleteness";
import { protectedSectionMeta, type ProtectedSectionRecord, type SectionMeta } from "./protectedDocuments";

export const PACKAGE_ASSEMBLY_VERSION = "factory-package-assembly/1.0.0";
const PROTECTED_KINDS = ["ANSWER_KEY", "RUBRIC"] as const;

export type GuideUnits = Readonly<{ guideId: string; renderedUnits: readonly string[]; sectionReceipts: readonly { sectionId: string; requestSha256: string; executionId: string }[] }>;
export type PackageAssemblyInput = Readonly<{
  blueprint: UnitBlueprint;
  artifacts: readonly FactoryArtifact[];
  executionId: string;
  rulesSha256: string;
  /** Every request the gate dispatched in this execution (receipt requestHash), in order. */
  dispatched: readonly string[];
  finalRequest: (unit: string) => string | undefined;
  /** Requests of attempts later re-dispatched for the same unit: never valid evidence. */
  superseded: ReadonlySet<string>;
  /** The final accepted request of each per-resource authored document (null when not model-authored). */
  documentRequests: Readonly<Record<string, string | null>>;
  /** Derivation records of the protected documents, from the executor that assembled them. */
  derivation: readonly ProtectedSectionRecord[];
  /** Teacher guides authored section by section: the rendered section units and the retained unit receipts. */
  guides: readonly GuideUnits[];
  lessonRequirements: LessonRequirements | null;
  packageCheckPassed: boolean;
  provenance: Provenance;
}>;

export function teacherGuideSectionMeta(document: FactoryArtifact, guide: GuideUnits, executionId: string): { meta: SectionMeta[]; codes: string[] } {
  const sections = (document.payload as DocumentCandidate).sections;
  const codes: string[] = [];
  if (guide.renderedUnits.length !== sections.length) codes.push(`tg_record_units_mismatch:${document.id}:${guide.renderedUnits.length}!=${sections.length}`);
  const meta = sections.map((_, i): SectionMeta => {
    const unit = guide.renderedUnits[i];
    const receipt = guide.sectionReceipts.find((r) => r.sectionId === unit);
    if (!unit || !receipt) codes.push(`tg_record_section_unbound:${document.id}#${i}`);
    else if (receipt.executionId !== executionId) codes.push(`tg_record_section_foreign_execution:${document.id}#${i}`);
    return { source: null, itemId: null, itemVersion: null, itemHash: null, specHash: null, scored: false, provenance: "AUTHORED", requestSha256: receipt?.requestSha256 ?? null };
  });
  return { meta, codes };
}

export function assemblePackage(input: PackageAssemblyInput) {
  const { blueprint, artifacts } = input;
  const codes: string[] = [];
  const records: AssemblyRecord[] = [];
  const idOf = (kind: string) => blueprint.resources.filter((r) => r.kind === kind).map((r) => r.id);
  const required = [...PROTECTED_KINDS.flatMap(idOf), ...idOf("TEACHER_GUIDE")];
  for (const id of required) {
    const document = artifacts.find((a) => a.id === id);
    if (!document || document.payload.kind !== "DOCUMENT") { codes.push(`assembly_document_not_generated:${id}`); continue; }
    const kind = blueprint.resources.find((r) => r.id === id)!.kind;
    let meta: SectionMeta[];
    if (kind === "TEACHER_GUIDE" && input.guides.some((g) => g.guideId === id)) {
      const r = teacherGuideSectionMeta(document, input.guides.find((g) => g.guideId === id)!, input.executionId);
      codes.push(...r.codes);
      meta = r.meta;
    } else {
      if (kind !== "TEACHER_GUIDE" && !input.derivation.some((r) => r.documentId === id)) codes.push(`assembly_derivation_missing:${id}`);
      meta = protectedSectionMeta(document, input.derivation, artifacts, input.documentRequests[id] ?? null);
    }
    records.push(buildAssemblyRecord({ document, executionId: input.executionId, rulesSha256: input.rulesSha256, sections: meta }));
  }
  const receipts = new Set(input.dispatched.filter((h) => !input.superseded.has(h)));
  const answerKeyId = idOf("ANSWER_KEY")[0] ?? "", rubricId = idOf("RUBRIC")[0] ?? "";
  const bound = codes.length === 0;
  // Resolve the expected hash from run-local dispatch history independently of claimed receipts.
  const expectedRequest = (id: string, index: number) => {
    const guide = input.guides.find((g) => g.guideId === id);
    return input.finalRequest(guide ? id + "#" + guide.renderedUnits[index] : id);
  };
  const context = bound ? { records, expectedRequest, executionId: input.executionId, rulesSha256: input.rulesSha256, receipts, answerKeyId, rubricId, requiredDocumentIds: required } : undefined;
  const gate = [...codes, ...verifyPackageManifest(blueprint, artifacts, undefined, context)];
  const verdict = packageVerdict(blueprint, artifacts, input.lessonRequirements);
  const ownEvidence = completenessCallback(verdict);
  const completeness = (blocked: string[]) => (a: FactoryArtifact) => blocked.length ? { complete: false, codes: blocked.slice(0, 12) } : ownEvidence(a);
  const blockers = [...gate, ...(verdict.packageComplete ? [] : ["package_incomplete"]), ...(input.packageCheckPassed ? [] : ["package_check_not_passed"])];
  let manifest = buildPackageManifest({ blueprint, artifacts, provenance: input.provenance, completeness: completeness(blockers), assembly: bound ? records : undefined });
  const final = verifyPackageManifest(blueprint, artifacts, manifest, context);
  // The bound manifest itself must verify; if it does not, nothing in it may be COMPLETE.
  if (final.length && manifest.resources.some((r) => r.outcome === "COMPLETE"))
    manifest = buildPackageManifest({ blueprint, artifacts, provenance: input.provenance, completeness: completeness(final), assembly: bound ? records : undefined });
  return { version: PACKAGE_ASSEMBLY_VERSION, status: bound && gate.length === 0 && final.length === 0 ? "BOUND" as const : "REFUSED" as const,
    codes: [...new Set([...gate, ...final])], records: bound && !gate.length && !final.length ? records : [], manifest, verdict };
}
