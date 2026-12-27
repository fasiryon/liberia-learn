/** Legacy fixtures are audit-only. Only persisted records have a registered digest.
 * A projected current proof cannot stand in for a historical run. */
import { describe, expect, it } from "vitest";
import { digest } from "@/lib/content-factory/v2/blueprint";
import { inspectArchivedProof, MODEL_PROOF_VERSION, replayHistoricalProof, replayModelProof, type ModelProof } from "@/lib/content-factory/v2/modelExecutors";
import { archivedProof, hasArchivedProof } from "./fixtures/factory/archivedProof";
import { runReference } from "./fixtures/factory/reference/runReference";
import { finalizeRunAdmission, REQUIRED_RUN_STAGES } from "@/lib/content-factory/v2/safetyEnforcers";

const current = (async () => (await runReference()).proof)();
/** A pre-wiring (f404be04^) proof: today's body without packageCompleteness, sealed under the same 1.0.0 label. */
const legacyOf = (proof: ModelProof) => {
  const { proofHash: _h, packageCompleteness: _pc, ...body } = proof;
  const old = { ...body, schemaVersion: "factory-model-proof/1.0.0" };
  return { ...old, proofHash: digest(old.schemaVersion, old) } as unknown as ModelProof;
};
/** Every top-level key of the proof body, in a stable order: the "shape" a version must name. */
const shapeOf = (proof: object) => Object.keys(proof).filter((k) => k !== "proofHash").sort();

describe("versioned proof replay", () => {
  it("GUARD: today's proof replays byte-identically from its own transcript", async () => {
    const proof = await current;
    expect(await replayModelProof(proof)).toEqual(proof);
  });

  it("GUARD (today's behaviour, the reason for this file): a pre-wiring proof cannot be fully replayed", async () => {
    await expect(replayModelProof(legacyOf(await current))).rejects.toThrow("factory_replay_version_unknown");
  });

  it("GUARD: an altered recorded field is refused, even when resealed", async () => {
    const proof = await current;
    const { proofHash: _h, ...body } = proof;
    const tampered = { ...body, liveEligible: !proof.liveEligible };
    await expect(replayModelProof({ ...tampered, proofHash: digest(MODEL_PROOF_VERSION, tampered) } as ModelProof)).rejects.toThrow(/factory_replay_/);
  });

  it("GUARD: an unknown schemaVersion is refused, never replayed as the current one", async () => {
    const proof = await current;
    const { proofHash: _h, ...body } = proof;
    const unknown = { ...body, schemaVersion: "factory-model-proof/9.9.9" };
    await expect(replayModelProof({ ...unknown, proofHash: digest(MODEL_PROOF_VERSION, unknown) } as unknown as ModelProof)).rejects.toThrow(/factory_replay_/);
  });

  it("separates current proof shape from a fabricated pre-wiring shape", async () => {
    const proof = await current;
    expect(proof.schemaVersion).toBe("factory-model-proof/1.1.0");
    expect(shapeOf(proof)).not.toEqual(shapeOf(legacyOf(proof)));
    expect(() => inspectArchivedProof(legacyOf(proof))).toThrow("factory_replay_unregistered_history");
    const { proofHash: _h, packageCompleteness: _c, ...partial } = proof;
    await expect(replayModelProof({ ...partial, proofHash: digest(MODEL_PROOF_VERSION, partial) } as ModelProof))
      .rejects.toThrow("factory_replay_shape_unknown");
  });

  it("refuses an old-format or current proof that was edited after it was sealed (a made-up proof, so this runs everywhere)", async () => {
    const proof = await current, old = legacyOf(proof);
    for (const read of [inspectArchivedProof, replayHistoricalProof]) {
      expect(() => read({ ...old, receipts: [] })).toThrow("factory_replay_hash_mismatch");
      expect(() => read({ ...old, proofHash: "0".repeat(64) })).toThrow("factory_replay_hash_mismatch");
      expect(() => read(old)).toThrow("factory_replay_unregistered_history");
    }
    await expect(replayModelProof({ ...proof, liveEligible: !proof.liveEligible } as ModelProof)).rejects.toThrow("factory_replay_hash_mismatch");
  });

  it.skipIf(!hasArchivedProof)("compares every archived field to retained bytes and refuses any resealed change", async () => {
    const stored = archivedProof();
    expect(inspectArchivedProof(stored).shape).toBe("RECORDED_FIXTURE");
    await expect(replayModelProof(stored)).rejects.toThrow("factory_replay_version_unknown");
    const { proofHash: _h, ...body } = stored;
    const changed = { ...body, receipts: [] };
    expect(() => inspectArchivedProof({ ...changed, proofHash: digest(body.schemaVersion, changed) })).toThrow("factory_replay_unregistered_history");
  });

  it.skipIf(!hasArchivedProof)("never confers eligibility on historical evidence", () => {
    expect(inspectArchivedProof(archivedProof())).toMatchObject({ liveEligible: false, comparison: "ARCHIVE_ONLY", replayedAs: "LEGACY" });
  });
  it("a current proof is recomputed, not archived", async () => {
    const proof = await current;
    const rebuilt = await replayModelProof(proof);
    expect(rebuilt.packageCompleteness.version).toBe(proof.packageCompleteness.version);
    expect(rebuilt.orderRules?.sha256).toBe(proof.orderRules?.sha256);
  });

  it("admission refuses legacy evidence even with passing stages", () => {
    const allPass = Object.fromEntries(REQUIRED_RUN_STAGES.filter((s) => s !== "SAFETY_S6_DRAFT_ONLY").map((s) => [s, "PASS"]));
    const summary = finalizeRunAdmission({ authority: "AI_DRAFT_ONLY", publication: "NONE", learnerVisible: false, deliverability: "AI_DRAFT_ONLY_UNDELIVERABLE_UNTIL_G0",
      failure: null, outcomes: { safety: {} }, stages: allPass, proofReplay: "LEGACY" }, { authority: "AI_DRAFT_ONLY" });
    expect(summary.admissionFindings).toContain("proof_replay_legacy");
    expect(summary.generationEligible).toBe(false);
    for (const version of [undefined, "factory-model-proof/1.0.0", "factory-model-proof/9.9.9"]) {
      const live = finalizeRunAdmission({ ...summary, mode: "LIVE", proofReplay: "CURRENT" },
        { authority: "AI_DRAFT_ONLY", schemaVersion: version });
      expect(live.admissionFindings).toContain("proof_version_not_current");
      expect(live.admissibleForInternalAcceptance).toBe(false);
    }
  });
});
