import { mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { buildFixtureProof, writeProofDirectory, replayProofDirectory, parseProofArguments } from "@/scripts/content-factory-v4/modelProofCli";

describe("offline factory proof handoff", () => {
  it("defaults to fixture mode and refuses live mode without invoking a transport", () => {
    expect(parseProofArguments([])).toMatchObject({ mode: "FIXTURE", order: "GO-G04-P1-MATH-U1" });
    expect(parseProofArguments(["--request", "curriculum/factory-model-proof/request.fixture.json"])).toEqual(parseProofArguments([]));
    expect(() => parseProofArguments(["--live"])).toThrow("factory_live_execution_not_authorized");
    expect(() => parseProofArguments(["--budget-usd", "26"])).toThrow();
    expect(() => parseProofArguments(["--providers", "author=anthropic,evaluate=anthropic,critique=grok"])).toThrow("factory_reviewer_family_not_independent");
  });
  it("HISTORY: the one-lesson G4 order is refused before any call under Package Contract v2", async () => {
    // The write/replay mechanics below are re-proven on the G4 v2 full package (work order step 4).
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network prohibited"));
    try {
      await expect(buildFixtureProof(parseProofArguments([]))).rejects.toThrow(/^factory_plan_invalid:.*component_missing:QUIZ/);
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });
  it.skip("PENDING step 4 (G4 v2 package): writes immutable mock evidence and reconstructs byte-identical candidate files without keys", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network prohibited"));
    try {
      const evidence = await buildFixtureProof(parseProofArguments([]));
      expect(evidence.mode).toBe("FIXTURE");
      expect(evidence.liveModelCalls).toBe(0);
      expect(evidence.factory.result.artifacts).toHaveLength(1);
      expect(evidence.reviewContractFixture.result.solver).toEqual({ agreed: 1, keyed: 1 });
      const directory = path.join(mkdtempSync(path.join(tmpdir(), "ll-factory-proof-")), "sealed");
      writeProofDirectory(directory, evidence);
      const before = readFileSync(path.join(directory, "candidate.json"), "utf8");
      expect(await replayProofDirectory(directory)).toMatchObject({ byteIdentical: true, liveModelCalls: 0 });
      expect(readFileSync(path.join(directory, "candidate.json"), "utf8")).toBe(before);
      expect(() => writeProofDirectory(directory, evidence)).toThrow("factory_output_directory_exists");
      expect(network).not.toHaveBeenCalled();
      writeFileSync(path.join(directory, "candidate.json"), "{}");
      await expect(replayProofDirectory(directory)).rejects.toThrow("factory_replay_file_mismatch");
    } finally { network.mockRestore(); }
  });
});
