/**
 * Package-level C5 completeness (owner D4, T2 D4 ruling 12-14): EVERY C5 check over the generated package, composed in
 * one place so the gates can consume a single verdict. A resource is COMPLETE only with no finding; any REFER or REJECT
 * blocks it and the package (REJECT dominates). Absent, skipped or unrun checks are never an empty success:
 *   - a planned resource with no artifact, or an artifact nobody planned  -> REJECT;
 *   - a LESSON when the lesson requirements were not supplied            -> REJECT (check could not run).
 * It decides completeness only. It never grants eligibility, acceptance or delivery; consumers may only withhold.
 *
 * Mirrors T1's resourceFindings() (feat/t1-m1-c2-authoring-contract, resourceCompleteness.ts) for the common and
 * assessment checks, and adds the three C5 checks the live summary did not yet run: lesson completeness, example
 * independence (lesson vs live items) and package answer positions.
 */
import { checkAssessmentCompleteness, checkExampleIndependence, checkLessonCompleteness, checkPackageAnswerPositions,
  checkSubstantiveCompleteness, completenessEvidence, lessonExampleUnits, type CompletenessFinding, type LiveItem } from "./completeness";

export const PACKAGE_COMPLETENESS_VERSION = "factory-package-completeness/1.0.0" as const;

const REQUIRED_NON_EMPTY: Readonly<Record<string, readonly string[]>> = Object.freeze({
  DOCUMENT: ["sections"], ASSESSMENT: ["items", "specs"], ACTIVITY: ["definition"],
});

export type PlannedResource = { id: string; kind: string; dependsOn: readonly string[] };
export type PackageArtifact = { id: string; payload?: { kind?: string } & Record<string, unknown> };
export type { LessonRequirements } from "./orderRules";
import type { LessonRequirements } from "./orderRules";
export type PackageCompletenessInput = {
  resources: readonly PlannedResource[];
  version: string;
  artifacts: readonly PackageArtifact[];
  /** Exact echoes of these are FILLER (the plan's objective statements). */
  planStatements?: readonly string[];
  governedMisconceptionIds?: ReadonlySet<string>;
  /** From the order's rules; required whenever a LESSON is planned. */
  lesson?: LessonRequirements;
};
export type PackageCompleteness = {
  version: typeof PACKAGE_COMPLETENESS_VERSION;
  resources: Record<string, { complete: boolean; codes: string[] }>;
  packageComplete: boolean;
  findings: CompletenessFinding[];
};

type Item = { itemId: string; stimulus?: { prompt?: string; context?: string | null; options?: { optionId: string; text: string }[] } };
type Spec = { itemId: string; key?: { kind: string; correctOptionId?: string; acceptedAnswers?: readonly string[]; key?: { value: number } } };

/** Keyed live items with their answers, read from the generated assessments themselves (rubric items have no single answer). */
export function liveItemsFromArtifacts(artifacts: readonly PackageArtifact[]): LiveItem[] {
  return artifacts.flatMap((a) => {
    if (a.payload?.kind !== "ASSESSMENT") return [];
    const items = (a.payload.items ?? []) as Item[], specs = (a.payload.specs ?? []) as Spec[];
    return items.flatMap((item): LiveItem[] => {
      const k = specs.find((s) => s.itemId === item.itemId)?.key;
      const answers = !k ? [] : k.kind === "NUMERIC" && k.key ? [String(k.key.value)] : k.kind === "SHORT_CONSTRUCTED" ? [...(k.acceptedAnswers ?? [])]
        : k.kind === "SINGLE_SELECT" ? (item.stimulus?.options ?? []).filter((o) => o.optionId === k.correctOptionId).map((o) => o.text) : [];
      return answers.length ? [{ itemId: `${a.id}#${item.itemId}`, text: `${item.stimulus?.prompt ?? ""} ${item.stimulus?.context ?? ""}`, answers }] : [];
    });
  });
}

export function packageCompleteness(input: PackageCompletenessInput): PackageCompleteness {
  const findings: CompletenessFinding[] = [];
  const planned = new Map(input.resources.map((r) => [r.id, r]));
  const knownIds = new Map(input.resources.map((r) => [r.id, { kind: r.kind, version: input.version }]));
  const byId = new Map<string, PackageArtifact>();
  for (const a of input.artifacts) {
    if (!planned.has(a.id)) findings.push({ rule: "REF_UNRESOLVED", result: "REJECT", resourceId: a.id, path: "artifact", evidence: "artifact not in the plan" });
    else if (byId.has(a.id)) findings.push({ rule: "SEQUENCE_INVALID", result: "REJECT", resourceId: a.id, path: "artifact", evidence: "duplicate artifact for a planned resource" });
    else byId.set(a.id, a);
  }
  const live = liveItemsFromArtifacts(input.artifacts);
  const assessments = [...byId.values()].filter((a) => a.payload?.kind === "ASSESSMENT");
  const pkg = assessments.length ? checkPackageAnswerPositions(assessments.map((a) => ({ resourceId: a.id, payload: a.payload as never }))) : [];

  const perResource: Record<string, CompletenessFinding[]> = {};
  for (const r of input.resources) {
    const a = byId.get(r.id), own: CompletenessFinding[] = [];
    const payload = a?.payload;
    if (!a) own.push({ rule: "EMPTY_REQUIRED", result: "REJECT", resourceId: r.id, path: "artifact", evidence: "planned resource not generated" });
    else if (!payload) own.push({ rule: "EMPTY_REQUIRED", result: "REJECT", resourceId: r.id, path: "payload", evidence: "no payload" });
    else {
      own.push(...checkSubstantiveCompleteness({ resourceId: r.id, payload, planStatements: input.planStatements ?? [],
        requiredNonEmpty: REQUIRED_NON_EMPTY[String(payload.kind)] ?? [], knownIds,
        referencePaths: payload.kind === "DOCUMENT" && r.dependsOn.length > 0 ? [{ path: "references" }] : [] }));
      if (payload.kind === "ASSESSMENT") own.push(...checkAssessmentCompleteness(r.id, payload as never, input.governedMisconceptionIds), ...pkg);
      if (payload.kind === "LESSON") {
        const scenes = ((payload as { candidate?: { scenes?: unknown[] } }).candidate?.scenes ?? []) as Record<string, unknown>[];
        if (!input.lesson) own.push({ rule: "EMPTY_REQUIRED", result: "REJECT", resourceId: r.id, path: "requirements.lesson", evidence: "lesson completeness not run: requirements not supplied" });
        else own.push(...checkLessonCompleteness(r.id, { scenes } as never, input.lesson));
        own.push(...checkExampleIndependence(r.id, lessonExampleUnits(scenes), live));
      }
    }
    perResource[r.id] = own;
    findings.push(...own);
  }
  const resources = Object.fromEntries(Object.entries(perResource).map(([id, f]) => [id, completenessEvidence(f)]));
  const orphan = findings.some((f) => !planned.has(f.resourceId) || f.path === "artifact" && f.evidence.startsWith("duplicate"));
  return { version: PACKAGE_COMPLETENESS_VERSION, resources, findings,
    packageComplete: input.resources.length > 0 && !orphan && Object.values(resources).every((r) => r.complete) };
}
