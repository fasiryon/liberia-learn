import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  EVIDENCE_LEVELS, PILOT_SCENARIOS, SCENARIO_GROUPS, evaluateReceipt, summarizeEvaluation,
  type ScenarioResult,
} from "@/scripts/e2e/pilot-acceptance-contract";

const pass = (id: string, observed: ScenarioResult["observed"]): ScenarioResult => ({ id, outcome: "PASS", observed });

describe("pilot acceptance contract: integrity of the scenario list", () => {
  it("ids are unique and every group exists", () => {
    const ids = PILOT_SCENARIOS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of PILOT_SCENARIOS) expect(Object.keys(SCENARIO_GROUPS)).toContain(s.group);
  });
  it("every group has at least one scenario", () => {
    for (const g of Object.keys(SCENARIO_GROUPS)) expect(PILOT_SCENARIOS.some((s) => s.group === g), g).toBe(true);
  });
  it("every requirement is a known evidence level, and no scenario requires only MOCK evidence", () => {
    for (const s of PILOT_SCENARIOS) {
      expect(EVIDENCE_LEVELS).toContain(s.requires);
      expect(s.requires, `${s.id} must not be satisfiable by mocked tests`).not.toBe("MOCK");
    }
  });
  it("every cited existing coverage points at a real spec file that contains the cited title fragment", () => {
    for (const s of PILOT_SCENARIOS) for (const c of s.existing ?? []) {
      expect(existsSync(c.spec), `${s.id}: ${c.spec}`).toBe(true);
      expect(readFileSync(c.spec, "utf8").toLowerCase(), `${s.id}: "${c.title}" in ${c.spec}`).toContain(c.title.toLowerCase());
    }
  });
  it("a scenario with no blocking work package is either already covered or explicitly listed as new work", () => {
    const unblockedWithoutCoverage = PILOT_SCENARIOS.filter((s) => s.blockedBy.length === 0 && !s.existing?.length).map((s) => s.id);
    // Runnable today but unwritten: the learner network-payload scan for answer keys (T1 next harness step).
    expect(unblockedWithoutCoverage).toEqual(["G7.answer-key-payload-scan"]);
  });
});

describe("pilot acceptance contract: receipt judgement never relaxes a requirement", () => {
  const all = (level: ScenarioResult["observed"] = "DEVICE") => PILOT_SCENARIOS.map((s) => pass(s.id, level));

  it("READY only when every scenario passes at or above its required evidence", () => {
    const e = evaluateReceipt(all());
    expect(e.pilot).toBe("READY");
    expect(e.counts.PASS).toBe(PILOT_SCENARIOS.length);
  });
  it("a PASS observed below the requirement is BELOW_REQUIRED_EVIDENCE, never PASS", () => {
    const e = evaluateReceipt([pass("G3.submit-mark-approve", "MOCK"), pass("G3.record-writer-race", "NATIVE_DB")]);
    expect(e.verdicts["G3.submit-mark-approve"]).toBe("BELOW_REQUIRED_EVIDENCE");
    expect(e.verdicts["G3.record-writer-race"]).toBe("PASS");
    expect(e.passedByEvidence.MOCK).toBe(0);
    expect(e.pilot).toBe("NOT_READY");
  });
  it("SKIPPED and NOT_RUN never count as PASS; a missing scenario is NOT_RUN", () => {
    const e = evaluateReceipt([{ id: "G12.role-sign-in", outcome: "SKIPPED", observed: "BROWSER" }, { id: "G12.revocation", outcome: "NOT_RUN", observed: "BROWSER" }]);
    expect(e.verdicts["G12.role-sign-in"]).toBe("NOT_RUN");
    expect(e.verdicts["G12.revocation"]).toBe("NOT_RUN");
    expect(e.verdicts["G7.cross-school"]).toBe("NOT_RUN");
    expect(e.counts.PASS).toBe(0);
  });
  it("unknown and duplicate ids block READY; a duplicate is a FAIL", () => {
    const e = evaluateReceipt([...all(), pass("G99.invented", "DEVICE"), pass("G7.cross-school", "BROWSER")]);
    expect(e.unknownIds).toEqual(["G99.invented"]);
    expect(e.duplicateIds).toEqual(["G7.cross-school"]);
    expect(e.verdicts["G7.cross-school"]).toBe("FAIL");
    expect(e.pilot).toBe("NOT_READY");
  });
  it("HOSTED and DEVICE requirements are not met by local browser runs", () => {
    const e = evaluateReceipt([pass("G8.restore-drill", "BROWSER"), pass("G2.device", "HOSTED"), pass("G12.hosted-idp", "HOSTED")]);
    expect(e.verdicts["G8.restore-drill"]).toBe("BELOW_REQUIRED_EVIDENCE");
    expect(e.verdicts["G2.device"]).toBe("BELOW_REQUIRED_EVIDENCE");
    expect(e.verdicts["G12.hosted-idp"]).toBe("PASS");
  });
  it("summary line carries counts by verdict and by observed evidence", () => {
    const line = summarizeEvaluation(evaluateReceipt([pass("G7.cross-school", "BROWSER")]));
    expect(line).toMatch(/^PILOT_ACCEPTANCE NOT_READY pass=1 fail=0 below_evidence=0 not_run=\d+ unknown=0 duplicate=0 \| passed_by_evidence MOCK=0 NATIVE_DB=0 BROWSER=1 HOSTED=0 DEVICE=0$/);
  });
});
