/**
 * C6 (owner 2026-12-14 "full package manifest"; T2 C5 v1.0 common D checks): one manifest per generated package that
 * states, for every PLANNED resource in blueprint order, exactly what exists: identity, kind, role, audience,
 * objectives, version, content hash, dependencies pinned to exact bytes, and the owner's outcome state.
 *
 * - The manifest never claims more than the evidence: a resource without an artifact is PLANNED; with one it is
 *   GENERATED unless completeness evidence says COMPLETE (a REFER or REJECT keeps it GENERATED). ACCEPTED is never
 *   produced here: acceptance comes only from independent review records outside the factory.
 * - `provenance` separates FIXTURE packages (hand-authored, zero-cost rehearsal) from MODEL packages (provider
 *   output). A fixture manifest can never be read as evidence of AI generation (owner 12-14).
 * - verifyPackageManifest() is the structural gate: exact resource set and order, role agreement, dependencies
 *   equal to the plan and resolving to the exact bytes of the referenced artifacts, a shared blueprint, and every
 *   planned task mapped to real items exactly once. It reports failures; it does not repair.
 */
import { blueprintRef, digest, type UnitBlueprint } from "./blueprint";
import type { FactoryArtifact } from "./types";
import type { OutcomeState } from "./generationDiagnostics";
import { verifyAssemblyCoverage, verifyAssemblyRecord, type AssemblyRecord } from "./assemblyRecord";
import { protectedDeriver } from "./protectedDocuments";

export const PACKAGE_MANIFEST_VERSION = "factory-package-manifest/1.0.0";
export type Provenance = "FIXTURE" | "MODEL";
type Evidence = { complete: boolean; codes: string[] } | null;

export function buildPackageManifest(input: {
  blueprint: UnitBlueprint; artifacts: readonly FactoryArtifact[]; provenance: Provenance;
  completeness?: (artifact: FactoryArtifact) => Evidence;
  /** Trusted assembly records (T2 ruling 12-14), bound by hash. Omitted for packages built before the record existed. */
  assembly?: readonly AssemblyRecord[];
}) {
  const resources = input.blueprint.resources.map((plan) => {
    const artifact = input.artifacts.find((a) => a.id === plan.id);
    const base = { id: plan.id, kind: plan.kind, role: plan.role, audience: plan.audience, objectiveIds: [...plan.objectiveIds], dependsOn: [...plan.dependsOn] };
    if (!artifact) return { ...base, outcome: "PLANNED" as OutcomeState, reason: "no_artifact_generated", version: null, contentHash: null, dependencies: [] };
    const evidence = input.completeness?.(artifact) ?? null;
    const outcome: OutcomeState = evidence?.complete ? "COMPLETE" : "GENERATED";
    const reason = !evidence ? "completeness_checks_not_run" : evidence.complete ? "completeness_verified" : evidence.codes.join(";") || "incomplete";
    return { ...base, outcome, reason, version: artifact.version, contentHash: artifact.contentHash,
      dependencies: artifact.dependencies.map((d) => ({ id: d.id, version: d.version, contentHash: d.contentHash })) };
  });
  const tasks = (input.blueprint.assessmentPlan ?? []).map((t) => ({ id: t.id, resourceId: t.resourceId, itemIds: [...t.itemIds], scoring: t.scoring, optional: t.optional === true }));
  const body = {
    schemaVersion: PACKAGE_MANIFEST_VERSION,
    provenance: input.provenance,
    /** Stated on every manifest so no reader mistakes a fixture or a draft for an accepted package. */
    authority: "AI_DRAFT_ONLY" as const,
    blueprint: blueprintRef(input.blueprint),
    resources,
    tasks,
    ...(input.assembly ? { assembly: input.assembly.map((r) => ({ documentId: r.documentId, executionId: r.executionId, rulesSha256: r.rulesSha256, recordHash: r.recordHash })) } : {}),
    counts: { resources: resources.length, tasks: tasks.length, optionalTasks: tasks.filter((t) => t.optional).length,
      PLANNED: resources.filter((r) => r.outcome === "PLANNED").length, GENERATED: resources.filter((r) => r.outcome === "GENERATED").length,
      COMPLETE: resources.filter((r) => r.outcome === "COMPLETE").length, ACCEPTED: 0 },
    packageComplete: resources.length > 0 && resources.every((r) => r.outcome === "COMPLETE"),
  };
  return { ...body, manifestHash: digest("factory-package-manifest", body) };
}

/** Item ids actually present in an artifact (assessment items; activity items when the definition carries them). */
function itemIdsOf(artifact: FactoryArtifact): string[] {
  const p = artifact.payload as { kind: string; items?: { itemId: string }[]; definition?: { content?: { items?: { itemId?: string; id?: string }[] } } };
  if (p.kind === "ASSESSMENT") return (p.items ?? []).map((i) => i.itemId);
  if (p.kind === "ACTIVITY") return (p.definition?.content?.items ?? []).map((i) => i.itemId ?? i.id ?? "").filter(Boolean);
  return [];
}

/**
 * `assembly` (optional): the run's trusted assembly records plus the execution context. When given, every DOCUMENT
 * resource the plan derives from items (answer key, rubric) and every teacher guide must have exactly one verified
 * record, bound by hash in the manifest; any failure blocks COMPLETE and eligibility. A new manifest hash cannot refresh
 * stale evidence: records are re-verified against the current artifacts every time.
 */
export function verifyPackageManifest(blueprint: UnitBlueprint, artifacts: readonly FactoryArtifact[], manifest?: ReturnType<typeof buildPackageManifest>,
  assembly?: { records: readonly AssemblyRecord[]; executionId: string; rulesSha256: string; receipts: ReadonlySet<string>; answerKeyId: string; rubricId: string; expectedRequest: (id: string, index: number) => string | null | undefined; requiredDocumentIds: readonly string[] }): string[] {
  const failures: string[] = [];
  const planned = blueprint.resources.map((r) => r.id), produced = artifacts.map((a) => a.id);
  for (const id of planned.filter((id) => !produced.includes(id))) failures.push(`resource_missing:${id}`);
  for (const id of produced.filter((id) => !planned.includes(id))) failures.push(`resource_unplanned:${id}`);
  for (const id of new Set(produced.filter((id, i) => produced.indexOf(id) !== i))) failures.push(`resource_duplicate:${id}`);
  const ref = blueprintRef(blueprint);
  for (const a of artifacts) {
    const plan = blueprint.resources.find((r) => r.id === a.id);
    if (!plan) continue;
    if (a.blueprint.blueprintId !== ref.blueprintId || a.blueprint.version !== ref.version || a.blueprint.contentHash !== ref.contentHash) failures.push(`blueprint_mismatch:${a.id}`);
    if (a.role !== plan.role) failures.push(`role_mismatch:${a.id}`);
    // Kind-to-payload agreement is enforced by the validator (quality.ts) on every artifact; not duplicated here.
    const declared = a.dependencies.map((d) => d.id).sort(), expected = [...plan.dependsOn].sort();
    if (declared.join("|") !== expected.join("|")) failures.push(`dependencies_differ_from_plan:${a.id}`);
    for (const d of a.dependencies) {
      const target = artifacts.find((x) => x.id === d.id);
      if (!target) failures.push(`dependency_unresolved:${a.id}->${d.id}`);
      else if (target.version !== d.version || target.contentHash !== d.contentHash) failures.push(`dependency_stale:${a.id}->${d.id}`);
    }
  }
  // Every planned task maps to real items of its resource, and every item id is accounted for exactly once.
  const seen = new Map<string, number>();
  for (const t of blueprint.assessmentPlan ?? []) {
    const target = artifacts.find((a) => a.id === t.resourceId);
    if (!target) { failures.push(`task_resource_missing:${t.id}`); continue; }
    const present = itemIdsOf(target);
    // A scored task must name its items; an unscored in-lesson practice task may be carried by lesson scenes instead.
    if (!t.itemIds.length && t.scoring !== "NOT_SCORED") failures.push(`task_without_items:${t.id}`);
    for (const item of t.itemIds) {
      if (present.length && !present.includes(item)) failures.push(`task_item_missing:${t.id}:${item}`);
      seen.set(`${t.resourceId}:${item}`, (seen.get(`${t.resourceId}:${item}`) ?? 0) + 1);
    }
  }
  for (const [k, n] of seen) if (n > 1) failures.push(`task_item_counted_twice:${k}`);
  if (assembly) {
    for (const id of assembly.requiredDocumentIds) {
      const n = assembly.records.filter((r) => r.documentId === id).length;
      if (n === 0) failures.push(`assembly_record_missing:${id}`);
      if (n > 1) failures.push(`assembly_record_duplicate:${id}`);
    }
    for (const r of assembly.records) failures.push(...verifyAssemblyRecord({ blueprint, artifacts, record: r, executionId: assembly.executionId, rulesSha256: assembly.rulesSha256, receipts: assembly.receipts, derive: protectedDeriver(blueprint) }));
    for (const record of assembly.records) {
      record.sections.forEach((section, index) => {
        if (section.provenance !== "AUTHORED") return;
        const expected = assembly.expectedRequest?.(record.documentId, index);
        if (!expected || expected !== section.requestSha256)
          failures.push("assembly_receipt_unit_mismatch:" + record.documentId + "#" + index);
      });
    }
    const ak = assembly.records.find((r) => r.documentId === assembly.answerKeyId), rb = assembly.records.find((r) => r.documentId === assembly.rubricId);
    if (ak && rb) failures.push(...verifyAssemblyCoverage(blueprint, { answerKey: ak, rubric: rb }));
    const bound = (manifest as { assembly?: { documentId: string; recordHash: string }[] } | undefined)?.assembly;
    if (manifest && !bound) failures.push("manifest_assembly_unbound");
    for (const r of assembly.records) if (bound && !bound.some((b) => b.documentId === r.documentId && b.recordHash === r.recordHash)) failures.push(`manifest_assembly_stale:${r.documentId}`);
    for (const b of bound ?? []) if (!assembly.records.some((r) => r.documentId === b.documentId)) failures.push(`manifest_assembly_extra:${b.documentId}`);
  }
  if (manifest) {
    const { manifestHash, ...body } = manifest;
    if (digest("factory-package-manifest", body) !== manifestHash) failures.push("manifest_hash_mismatch");
    if (manifest.resources.map((r) => r.id).join("|") !== planned.join("|")) failures.push("manifest_order_differs_from_plan");
    for (const r of manifest.resources) {
      const a = artifacts.find((x) => x.id === r.id);
      if (r.outcome !== "PLANNED" && (!a || a.contentHash !== r.contentHash || a.version !== r.version)) failures.push(`manifest_stale:${r.id}`);
      if ((r.outcome as string) === "ACCEPTED") failures.push(`manifest_claims_acceptance:${r.id}`);
    }
  }
  return failures;
}
