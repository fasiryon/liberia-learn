/**
 * C6 package manifest on REAL factory output (runPackageV2 over the contract-complete G4 fixture package).
 * FIXTURE provenance: hand-built drafts, not provider output; validating it is not evidence of AI generation.
 */
import { describe, expect, it } from "vitest";
import { buildPackageManifest, verifyPackageManifest } from "@/lib/content-factory/v2/packageManifest";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { contractCompletePackage, g4Base } from "./fixtures/factory/contractCompletePackage";
import type { FactoryArtifact } from "@/lib/content-factory/v2/types";

const load = async () => { const blueprint = contractCompletePlan(g4Base()); const run = await contractCompletePackage(blueprint); return { blueprint, artifacts: run.artifacts }; };
const clone = <T,>(x: T): T => structuredClone(x);

describe("C6 package manifest", () => {
  it("a complete fixture package verifies; the manifest lists every planned resource in order with exact hashes", async () => {
    const { blueprint, artifacts } = await load();
    expect(artifacts.length).toBe(blueprint.resources.length);
    const m = buildPackageManifest({ blueprint, artifacts, provenance: "FIXTURE" });
    expect(verifyPackageManifest(blueprint, artifacts, m)).toEqual([]);
    expect(m.provenance).toBe("FIXTURE");
    expect(m.authority).toBe("AI_DRAFT_ONLY");
    expect(m.resources.map((r) => r.id)).toEqual(blueprint.resources.map((r) => r.id));
    for (const r of m.resources) expect(r.contentHash).toBe(artifacts.find((a) => a.id === r.id)!.contentHash);
    expect(m.tasks.length).toBe(blueprint.assessmentPlan.length);
  });

  it("without completeness evidence every resource is GENERATED, never COMPLETE, and nothing is ACCEPTED", async () => {
    const { blueprint, artifacts } = await load();
    const m = buildPackageManifest({ blueprint, artifacts, provenance: "FIXTURE" });
    expect(m.counts).toMatchObject({ GENERATED: artifacts.length, COMPLETE: 0, ACCEPTED: 0 });
    expect(m.packageComplete).toBe(false);
    expect(new Set(m.resources.map((r) => r.reason))).toEqual(new Set(["completeness_checks_not_run"]));
  });

  it("a REFER or REJECT keeps GENERATED; only positive evidence on every resource makes the package complete", async () => {
    const { blueprint, artifacts } = await load();
    const referred = buildPackageManifest({ blueprint, artifacts, provenance: "FIXTURE",
      completeness: (a) => a.id === artifacts[0].id ? { complete: false, codes: ["DEFERRED:REFER"] } : { complete: true, codes: [] } });
    expect(referred.resources[0]).toMatchObject({ outcome: "GENERATED", reason: "DEFERRED:REFER" });
    expect(referred.packageComplete).toBe(false);
    const all = buildPackageManifest({ blueprint, artifacts, provenance: "FIXTURE", completeness: () => ({ complete: true, codes: [] }) });
    expect(all.packageComplete).toBe(true);
    expect(all.counts.ACCEPTED).toBe(0);
  });

  it("a missing resource stays PLANNED and fails verification", async () => {
    const { blueprint, artifacts } = await load();
    const rest = artifacts.slice(1);
    const m = buildPackageManifest({ blueprint, artifacts: rest, provenance: "FIXTURE" });
    expect(m.resources[0]).toMatchObject({ outcome: "PLANNED", contentHash: null });
    expect(verifyPackageManifest(blueprint, rest, m)).toContain(`resource_missing:${artifacts[0].id}`);
  });

  it("adverse cases: unplanned, duplicate, wrong role, foreign blueprint, stale or unplanned dependency", async () => {
    const { blueprint, artifacts } = await load();
    const extra = { ...clone(artifacts[0]), id: "g4-unplanned" } as FactoryArtifact;
    expect(verifyPackageManifest(blueprint, [...artifacts, extra])).toContain("resource_unplanned:g4-unplanned");
    expect(verifyPackageManifest(blueprint, [...artifacts, clone(artifacts[1])])).toContain(`resource_duplicate:${artifacts[1].id}`);
    const roled = artifacts.map((a, i) => i === 1 ? { ...clone(a), role: "MEDIA_ACCESSIBILITY" } as FactoryArtifact : a);
    expect(verifyPackageManifest(blueprint, roled)).toContain(`role_mismatch:${artifacts[1].id}`);
    const foreign = artifacts.map((a, i) => i === 1 ? { ...clone(a), blueprint: { ...a.blueprint, contentHash: "f".repeat(64) } } : a);
    expect(verifyPackageManifest(blueprint, foreign)).toContain(`blueprint_mismatch:${artifacts[1].id}`);
    // This plan declares no dependencies, so declare one explicitly: the quiz depends on the lesson's exact bytes.
    const [lesson, quiz] = [artifacts[0], artifacts.find((a) => a.payload.kind === "ASSESSMENT")!];
    const dBlueprint = { ...blueprint, resources: blueprint.resources.map((r) => r.id === quiz.id ? { ...r, dependsOn: [lesson.id] } : r) };
    const pin = { id: lesson.id, version: lesson.version, contentHash: lesson.contentHash };
    const withDep = (dep: typeof pin | null) => artifacts.map((a) => a === quiz ? { ...clone(a), dependencies: dep ? [dep] : [] } : a);
    expect(verifyPackageManifest(dBlueprint, withDep(pin))).toEqual([]);
    expect(verifyPackageManifest(dBlueprint, withDep({ ...pin, contentHash: "0".repeat(64) }))).toContain(`dependency_stale:${quiz.id}->${lesson.id}`);
    expect(verifyPackageManifest(dBlueprint, withDep({ ...pin, version: "9.9.9" }))).toContain(`dependency_stale:${quiz.id}->${lesson.id}`);
    expect(verifyPackageManifest(dBlueprint, withDep(null))).toContain(`dependencies_differ_from_plan:${quiz.id}`);
    expect(verifyPackageManifest(blueprint, withDep(pin))).toContain(`dependencies_differ_from_plan:${quiz.id}`);
    expect(verifyPackageManifest(dBlueprint, withDep({ ...pin, id: "g4-ghost" }))).toEqual(expect.arrayContaining([`dependency_unresolved:${quiz.id}->g4-ghost`]));
  });

  it("a tampered or stale manifest, or one claiming acceptance, is refused", async () => {
    const { blueprint, artifacts } = await load();
    const m = buildPackageManifest({ blueprint, artifacts, provenance: "FIXTURE" });
    expect(verifyPackageManifest(blueprint, artifacts, { ...m, provenance: "MODEL" })).toContain("manifest_hash_mismatch");
    const changed = artifacts.map((a, i) => i === 0 ? { ...clone(a), contentHash: "1".repeat(64) } : a);
    expect(verifyPackageManifest(blueprint, changed, m)).toContain(`manifest_stale:${artifacts[0].id}`);
    const claims = { ...m, resources: m.resources.map((r, i) => i === 0 ? { ...r, outcome: "ACCEPTED" as never } : r) };
    expect(verifyPackageManifest(blueprint, artifacts, claims)).toContain(`manifest_claims_acceptance:${artifacts[0].id}`);
  });

  it("a scored task without items is refused; unscored in-lesson practice may have none", async () => {
    const { blueprint, artifacts } = await load();
    const scored = blueprint.assessmentPlan.find((x) => x.scoring === "KEYED")!;
    const bad = { ...blueprint, assessmentPlan: blueprint.assessmentPlan.map((x) => x === scored ? { ...x, itemIds: [] } : x) };
    expect(verifyPackageManifest(bad, artifacts)).toContain(`task_without_items:${scored.id}`);
  });

  it("every planned task maps to real items exactly once", async () => {
    const { blueprint, artifacts } = await load();
    const t = blueprint.assessmentPlan.find((x) => x.itemIds.length)!;
    const missing = { ...blueprint, assessmentPlan: blueprint.assessmentPlan.map((x) => x === t ? { ...x, itemIds: [...x.itemIds, "no-such-item"] } : x) };
    expect(verifyPackageManifest(missing, artifacts)).toContain(`task_item_missing:${t.id}:no-such-item`);
    const twice = { ...blueprint, assessmentPlan: [...blueprint.assessmentPlan, { ...t, id: `${t.id}-dup` }] };
    expect(verifyPackageManifest(twice, artifacts)).toContain(`task_item_counted_twice:${t.resourceId}:${t.itemIds[0]}`);
  });
});
