/**
 * C3 (first paid canary): exact, content-free generation diagnostics plus the owner's four outcome states.
 * Driven by the REAL canary-1 diagnostics (status, events, plan; no model content) from the retained proof.json.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { errorCodes, generationDiagnostics } from "@/lib/content-factory/v2/generationDiagnostics";

const REAL = JSON.parse(readFileSync("__tests__/fixtures/factory/canary1-diagnostics.json", "utf8"));
const real = () => generationDiagnostics({ status: REAL.status, events: REAL.events, resources: REAL.resources, artifacts: [], responsesRetained: REAL.responsesRetained });

describe("C3 diagnostics on the real canary-1 run", () => {
  it("names the failed role, both attempts and their exact codes and key names", () => {
    const d = real();
    expect(d.factoryStatus).toBe("FAILED");
    expect(d.artifactsProduced).toBe(0);
    expect(d.responsesRetained).toBe(2);
    expect(d.failures).toEqual([
      { role: "CURRICULUM_ARCHITECT", attempt: 1, status: "RETRY_REQUIRED", codes: ["unrecognized_keys"], keys: ["role", "objectiveIds", "dependsOn", "audience"] },
      { role: "CURRICULUM_ARCHITECT", attempt: 2, status: "FAILED", codes: ["unrecognized_keys"], keys: ["scaffold"] },
    ]);
    expect(d.failureCode).toBe("factory_generation_failed:CURRICULUM_ARCHITECT:unrecognized_keys");
  });

  it("reports all 11 planned resources as PLANNED, never complete", () => {
    const d = real();
    expect(d.resources).toHaveLength(11);
    expect(d.counts).toEqual({ PLANNED: 11, GENERATED: 0, COMPLETE: 0, ACCEPTED: 0 });
    expect(d.packageComplete).toBe(false);
  });
});

describe("C3 four outcome states (owner 2026-12-14)", () => {
  const resources = [{ id: "r1", kind: "LESSON", role: "LESSON_AUTHOR", audience: "LEARNER" }, { id: "r2", kind: "QUIZ", role: "ASSESSMENT_DESIGNER", audience: "LEARNER" }];
  const artifacts = [{ id: "r1", version: "1.0.0", contentHash: "a".repeat(64) }, { id: "r2", version: "1.0.0", contentHash: "b".repeat(64) }];

  it("a generated resource is GENERATED, never automatically COMPLETE, while completeness checks are absent", () => {
    const d = generationDiagnostics({ status: "AWAITING_HUMAN_REVIEW", events: [], resources, artifacts, responsesRetained: 2 });
    expect(d.resources.map((r) => [r.outcome, r.reason])).toEqual([["GENERATED", "completeness_checks_not_implemented"], ["GENERATED", "completeness_checks_not_implemented"]]);
    expect(d.packageComplete).toBe(false);
    expect(d.failureCode).toBeNull();
  });

  it("COMPLETE only with positive completeness evidence; a package is complete only if every resource is", () => {
    const d = generationDiagnostics({ status: "AWAITING_HUMAN_REVIEW", events: [], resources, artifacts, responsesRetained: 2,
      completeness: (a) => (a.id === "r1" ? { complete: true, codes: [] } : { complete: false, codes: ["worked_example_missing"] }) });
    expect(d.resources.map((r) => r.outcome)).toEqual(["COMPLETE", "GENERATED"]);
    expect(d.resources[1].reason).toBe("worked_example_missing");
    expect(d.packageComplete).toBe(false);
  });

  it("a factory run can never produce ACCEPTED", () => {
    const d = generationDiagnostics({ status: "AWAITING_HUMAN_REVIEW", events: [], resources, artifacts, responsesRetained: 2, completeness: () => ({ complete: true, codes: [] }) });
    expect(d.counts.ACCEPTED).toBe(0);
    expect(d.packageComplete).toBe(true);
  });

  it("a missing resource stays PLANNED and blocks package completeness", () => {
    const d = generationDiagnostics({ status: "REVISION_REQUIRED", events: [], resources, artifacts: [artifacts[0]], responsesRetained: 1, completeness: () => ({ complete: true, codes: [] }) });
    expect(d.resources.map((r) => r.outcome)).toEqual(["COMPLETE", "PLANNED"]);
    expect(d.packageComplete).toBe(false);
  });
});

describe("C3 never leaks model content", () => {
  it("withholds free text and non-identifier key names", () => {
    expect(errorCodes("The fraction 3/4 of 12 is 9 because...")).toEqual({ codes: ["[withheld]"], keys: [] });
    expect(errorCodes(JSON.stringify([{ code: "unrecognized_keys", keys: ["ok_key", "answer is 9"], path: [] }]))).toEqual({ codes: ["unrecognized_keys"], keys: ["ok_key", "[withheld]"] });
    expect(errorCodes("item_hash_mismatch;form_hash_mismatch")).toEqual({ codes: ["item_hash_mismatch", "form_hash_mismatch"], keys: [] });
    // T1 F2: C2 codes with paths and resource ids survive; value-bearing text is still withheld.
    expect(errorCodes("schema_too_small@resources:g4-frac-obj4-quiz;seal_field_authored:items[0].itemHash:g4-frac-obj4-quiz").codes)
      .toEqual(["schema_too_small@resources:g4-frac-obj4-quiz", "seal_field_authored:items[0].itemHash:g4-frac-obj4-quiz"]);
    expect(errorCodes("answer is 3/4 of 12").codes).toEqual(["[withheld]"]);
  });
});

describe("C3 is wired into the live summary", () => {
  it("runLiveCli reports generation diagnostics and sets failure when the factory returns FAILED", () => {
    const source = readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8");
    expect(source).toMatch(/generationDiagnostics\(/);
    expect(source).toMatch(/failure \?\? generation\?\.failureCode/);
  });
});
