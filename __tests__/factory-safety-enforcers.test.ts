import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SAFETY_ENFORCERS, SAFETY_ENFORCERS_AWAITING_ACCEPTANCE } from "@/lib/content-factory/v2/orderV11";
import { isLiveEligible, isPlanLiveEligible, validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import {
  checkBlindAnswerVerification, checkDraftOnlyAuthority, checkProtectedOutputContainment, checkProtectedResourceIsolation,
  REQUIRED_RUN_STAGES, admissionFindings, finalizeRunAdmission, protectedResourceIds, type LiveSummaryBase,
} from "@/lib/content-factory/v2/safetyEnforcers";

// Governed order 1.1.0 S2/S3/S5/S6 enforcers (CoS 2026-12-09) + RUN-LEVEL fail-closed admission (owner 12-09).
const res = (id: string, kind: string, audience: string, dependsOn: string[] = []) => ({ id, kind, role: "LESSON_AUTHOR", objectiveIds: ["o1"], dependsOn, audience }) as never;
const doc = (id: string, text: string) => ({ id, version: "1", contentHash: `h-${id}`, payload: { kind: "DOCUMENT", title: id, sections: [{ heading: "H", text }],
  textAlternative: "", keyboardPath: "", offlineInstructions: "", references: [] } }) as never;
const lesson = (id: string, body: string, purposes: string[] = ["EXPLAIN_CONCEPT"]) => ({ id, version: "1", contentHash: `h-${id}`,
  payload: { kind: "LESSON", candidate: { scenes: purposes.map((purpose, i) => ({ id: `sc${i}`, purpose, content: { body } })) } } }) as never;
const SECRET = "The correct answer is three eighths because the parts were not equal in size.";

describe("S2 protected resources (by kind or name, independent of declared audience)", () => {
  const blueprint = { resources: [res("lesson-1", "LESSON", "LEARNER"), res("g4-frac-obj4-answer-key", "ANSWER_KEY", "REVIEWER_ONLY"),
    res("g4-frac-obj4-rubric", "RUBRIC", "TEACHER")] };
  it("PASSes a clean package and returns the protected ids as evidence for downstream exclusion", () => {
    const o = checkProtectedResourceIsolation(blueprint, [lesson("lesson-1", "Fractions are equal parts."), doc("g4-frac-obj4-answer-key", SECRET)]);
    expect(o.status).toBe("PASS");
    expect(protectedResourceIds(blueprint)).toEqual(["g4-frac-obj4-answer-key", "g4-frac-obj4-rubric"]);
  });
  it("FAILs a protected resource declared LEARNER, even when its kind is not ANSWER_KEY (name-based)", () => {
    const o = checkProtectedResourceIsolation({ resources: [res("unit-model-answers", "WORKSHEET", "LEARNER")] }, []);
    expect(o.status).toBe("FAIL"); expect(o.findings).toEqual(["protected_resource_learner_audience:unit-model-answers"]);
  });
  it("FAILs a learner resource that depends on a protected one", () => {
    const o = checkProtectedResourceIsolation({ resources: [res("lesson-1", "LESSON", "LEARNER", ["g4-frac-obj4-rubric"]), res("g4-frac-obj4-rubric", "RUBRIC", "TEACHER")] }, []);
    expect(o.findings).toEqual(["learner_resource_depends_on_protected:lesson-1:g4-frac-obj4-rubric"]);
  });
  it("FAILs when a protected sentence appears on a learner surface; findings carry counts only, never the text", () => {
    const o = checkProtectedResourceIsolation(blueprint, [lesson("lesson-1", `Think about it. ${SECRET}`), doc("g4-frac-obj4-answer-key", SECRET)]);
    expect(o.status).toBe("FAIL"); expect(o.findings).toEqual(["protected_text_on_learner_surface:lesson-1:1"]);
    expect(JSON.stringify(o)).not.toContain("three eighths");
  });
});

describe("S3 protected output containment", () => {
  const repo = mkdtempSync(path.join(os.tmpdir(), "s3-repo-"));
  mkdirSync(path.join(repo, "artifacts", "factory-live"), { recursive: true });
  mkdirSync(path.join(repo, "public"), { recursive: true });
  it("PASSes inside artifacts/ (including a not-yet-created run directory)", () => {
    expect(checkProtectedOutputContainment("artifacts/factory-live/run-1", repo).status).toBe("PASS");
  });
  it.each([["public/run-1", "output_not_in_protected_root:public"], ["run-1", "output_not_in_protected_root:run-1"],
    ["artifacts", "output_not_in_protected_root:artifacts"], ["../elsewhere/run-1", "output_outside_repository_protected_roots"],
    ["artifacts/../curriculum/run-1", "output_not_in_protected_root:curriculum"]])("FAILs %s", (out, finding) => {
    const o = checkProtectedOutputContainment(out, repo);
    expect(o.status).toBe("FAIL"); expect(o.findings).toEqual([finding]);
  });
});

describe("S5 blind answer verification", () => {
  const ok = { keyedItemsMin: 3 as number | null,
    artifacts: [lesson("lesson-1", "x")], reviewEvidence: [{ solver: { agreed: 5, keyed: 5 } }], authorProviders: ["openai"] as never[], solverProvider: "anthropic" as never };
  it("PASSes full agreement from an independent family with no worked examples", () => {
    expect(checkBlindAnswerVerification(ok).status).toBe("PASS");
  });
  it.each([
    [{ reviewEvidence: [] }, "blind_solver_evidence_missing"],
    [{ reviewEvidence: [{ solver: { agreed: 4, keyed: 5 } }] }, "blind_solver_disagreement:1"],
    [{ reviewEvidence: [{ solver: { agreed: 2, keyed: 2 } }] }, "keyed_items_below_minimum:2<3"],
    [{ solverProvider: "openai" }, "solver_family_not_independent"],
    [{ authorProviders: [] }, "solver_family_not_independent"],
    [{ solverProvider: "unknown-provider" }, "solver_provider_unknown"],
    [{ keyedItemsMin: null }, "keyed_minimum_unspecified"],
    [{ artifacts: [lesson("lesson-1", "x", ["MODEL_WORKED_EXAMPLE"])] }, "worked_example_unstructured:lesson-1:sc0"],
  ])("FAILs closed %#", (over, finding) => {
    const o = checkBlindAnswerVerification({ ...ok, ...over } as never);
    expect(o.status).toBe("FAIL"); expect(o.findings).toContain(finding);
  });
});

describe("S6 draft-only authority", () => {
  const good = { authority: "AI_DRAFT_ONLY", publication: "NONE", learnerVisible: false, deliverability: "AI_DRAFT_ONLY_UNDELIVERABLE_UNTIL_G0" };
  it("PASSes the exact draft-only declaration", () => { expect(checkDraftOnlyAuthority(good, "AI_DRAFT_ONLY").status).toBe("PASS"); });
  it.each([[{ authority: "ACCEPTED" }], [{ publication: "PUBLISHED" }], [{ learnerVisible: true }], [{ deliverability: "DELIVERABLE" }],
    [{ academicAcceptance: "OWNER" }], [{ admitted: true }]])("FAILs %o", (over) => {
    expect(checkDraftOnlyAuthority({ ...good, ...over }, "AI_DRAFT_ONLY").status).toBe("FAIL");
  });
  it("FAILs when the proof itself is not draft-only", () => { expect(checkDraftOnlyAuthority(good, "OFFICIAL").status).toBe("FAIL"); });
});

describe("RUN-LEVEL fail-closed admission (owner 12-09)", () => {
  const STAGES = ["GENERATE", "PACKAGE_CHECK", "ANSWER_PROTECTION_CHECK", "AGE_APPROPRIATENESS_REVIEW", "AI_ACADEMIC_REVIEW_PANEL", "LIVE_ELIGIBILITY",
    "PACKAGE_COMPLETENESS", "SAFETY_S2_PROTECTED_RESOURCES", "SAFETY_S3_OUTPUT_CONTAINMENT", "SAFETY_S5_BLIND_VERIFICATION"];
  const base = (over: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({ authority: "AI_DRAFT_ONLY", publication: "NONE", learnerVisible: false,
    deliverability: "AI_DRAFT_ONLY_UNDELIVERABLE_UNTIL_G0", failure: null, stages: { ...Object.fromEntries(STAGES.map((s) => [s, "PASS"])), ...over },
    outcomes: { safety: {} }, ...extra });
  const proof = { authority: "AI_DRAFT_ONLY" };
  it("admissible only when every stage, including S6 on the real summary, is PASS", () => {
    const s = finalizeRunAdmission(base(), proof);
    expect(s.stages.SAFETY_S6_DRAFT_ONLY).toBe("PASS"); expect(s.admissibleForInternalAcceptance).toBe(true);
  });
  it.each(STAGES.flatMap((stage) => ["FAIL", "NOT_RUN", "REVISE"].map((v) => [stage, v])))("one %s = %s makes the WHOLE run non-admissible", (stage, v) => {
    expect(finalizeRunAdmission(base({ [stage]: v }), proof).admissibleForInternalAcceptance).toBe(false);
  });
  it("bases generation and internal admission on the complete run, even when the plan passed", () => {
    const clean = finalizeRunAdmission(base(), proof);
    expect(clean).toMatchObject({ generationEligible: true, admissibleForInternalAcceptance: true });
    const blocked = { generationEligible: false, admissibleForInternalAcceptance: false };
    for (const stage of STAGES) {
      for (const status of ["FAIL", "REVISE", "NOT_RUN"]) {
        expect(finalizeRunAdmission(base({ [stage]: status }), proof), stage).toMatchObject(blocked);
      }
      const missing = base();
      const stages = Object.fromEntries(Object.entries(missing.stages).filter(([key]) => key !== stage));
      expect(finalizeRunAdmission({ ...missing, stages }, proof), stage).toMatchObject(blocked);
    }
    expect(finalizeRunAdmission(base(), null)).toMatchObject(blocked);
    expect(finalizeRunAdmission(base({ EXTRA: "PASS" }), proof)).toMatchObject(blocked);
    expect(finalizeRunAdmission(base({}, { publication: "PUBLISHED" }), proof)).toMatchObject(blocked);
    expect(finalizeRunAdmission(base({}, { failure: "failed", generationEligible: true }), proof)).toMatchObject(blocked);
  });
  it("a mixed run (all PASS except one S-gate) is non-admissible", () => {
    expect(finalizeRunAdmission(base({ SAFETY_S5_BLIND_VERIFICATION: "FAIL" }), proof).admissibleForInternalAcceptance).toBe(false);
  });
  it("S6 is evaluated on the ACTUAL summary: a summary that claims publication is non-admissible", () => {
    const s = finalizeRunAdmission(base({}, { publication: "PUBLISHED" }), proof);
    expect(s.stages.SAFETY_S6_DRAFT_ONLY).toBe("FAIL"); expect(s.admissibleForInternalAcceptance).toBe(false);
  });
  it.each(STAGES)("T1 P1: OMITTING required stage %s makes the run non-admissible, with a finding", (stage) => {
    const stages = Object.fromEntries(STAGES.filter((s) => s !== stage).map((s) => [s, "PASS"]));
    const s = finalizeRunAdmission({ ...base(), stages } as unknown as LiveSummaryBase, proof);
    expect(s.admissibleForInternalAcceptance).toBe(false);
    expect(s.admissionFindings).toContain(`required_stage_missing:${stage}`);
  });
  it.each([["unknown key", { SAFETY_S9_FUTURE: "PASS" }, "stage_unknown:SAFETY_S9_FUTURE"], ["misspelled key", { SAFETY_S2_PROTECTED_RESOURCE: "PASS" }, "stage_unknown:SAFETY_S2_PROTECTED_RESOURCE"],
    ["lowercase pass", { GENERATE: "pass" }, "stage_not_pass:GENERATE:pass"], ["null", { GENERATE: null }, "stage_not_pass:GENERATE:null"],
    ["undefined", { GENERATE: undefined }, "stage_not_pass:GENERATE:undefined"]])("T1 P1: %s is non-admissible", (_l, over, finding) => {
    const s = finalizeRunAdmission(base(over as never), proof);
    expect(s.admissibleForInternalAcceptance).toBe(false); expect(s.admissionFindings).toContain(finding);
  });
  it("T1 P1 probe: a summary with ONLY {AUTHORING: PASS} is non-admissible", () => {
    const s = finalizeRunAdmission({ ...base(), stages: { AUTHORING: "PASS" } } as unknown as LiveSummaryBase, proof);
    expect(s.admissibleForInternalAcceptance).toBe(false);
    expect(s.admissionFindings.filter((f: string) => f.startsWith("required_stage_missing")).length).toBe(REQUIRED_RUN_STAGES.length - 1); // S6 is added by finalize
  });
  it("the required set is exactly the CLI's stages plus S6, and admissionFindings is empty only for a clean run", () => {
    expect([...REQUIRED_RUN_STAGES].sort()).toEqual([...STAGES, "SAFETY_S6_DRAFT_ONLY"].sort());
    expect(admissionFindings({ ...Object.fromEntries(STAGES.map((s) => [s, "PASS"])), SAFETY_S6_DRAFT_ONLY: "PASS" }, null)).toEqual([]);
  });
  it("no proof => S6 NOT_RUN => non-admissible; a run failure => non-admissible", () => {
    expect(finalizeRunAdmission(base(), null).admissibleForInternalAcceptance).toBe(false);
    expect(finalizeRunAdmission(base({}, { failure: "factory_live_failed" }), proof).admissibleForInternalAcceptance).toBe(false);
  });
});

describe("registry: implemented enforcers never lower the live gate before acceptance", () => {
  it("REGISTRATION CANDIDATE (CoS 12-13, needs Atlas ACCEPT): S1-S6 registered; nothing awaiting (disjoint)", () => {
    expect(Object.keys(SAFETY_ENFORCERS).sort()).toEqual(["S1-ANSWER-FREE-LEARNER", "S2-PROTECTED-RESOURCES", "S3-FORM-B", "S4-AGE", "S5-MATH", "S6-DRAFT-ONLY"]);
    expect(Object.keys(SAFETY_ENFORCERS_AWAITING_ACCEPTANCE)).toEqual([]);
    expect(SAFETY_ENFORCERS["S5-MATH"]).toContain("factory-worked-example-correctness@1.4.2");
  });
  // T1 12-13 (AR1 v10, T2 homework ruling): this test's guarantee is kept, its premise updated. With every delivery now resolved
  // (D-RET option A + homework), the PLAN half becomes eligible; registration alone still lowers nothing: (1) the plan is eligible
  // only because every delivery resolves (reverting the homework timing makes it ineligible again), and (2) full live eligibility
  // stays false without a generated package's checkPackageV2 PASS. Flagged to CoS/Atlas as a gate-relevant change.
  it("with S1-S6 registered the AR1 order is plan-eligible only through resolved deliveries, and never live-eligible without a package PASS", () => {
    const build = buildGovernedOrder({ orderPath: "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json", repositoryCommit: "0".repeat(40) }) as never as
      { blueprint: { packageRequirements?: { orderV11?: { safetyControls: { id: string; enforcement: string }[] } } } };
    const controls = build.blueprint.packageRequirements?.orderV11?.safetyControls ?? [];
    expect(Object.fromEntries(controls.map((c) => [c.id, c.enforcement]))).toEqual({ "S1-ANSWER-FREE-LEARNER": "ENFORCED", "S2-PROTECTED-RESOURCES": "ENFORCED",
      "S3-FORM-B": "ENFORCED", "S4-AGE": "ENFORCED", "S5-MATH": "ENFORCED", "S6-DRAFT-ONLY": "ENFORCED" });
    const plan = validatePackagePlan(build.blueprint as never);
    expect(plan.deliveryPending).toEqual([]);
    expect(isPlanLiveEligible(plan)).toBe(true);
    expect(isLiveEligible(plan, null)).toBe(false);
    expect(isLiveEligible(plan, { status: "REVISION_REQUIRED" })).toBe(false);
    expect(isLiveEligible(plan, { status: "PASS", draftPolicies: ["S6-DRAFT-ONLY"] })).toBe(false);
    // The same order with the pre-ruling homework timing (v9): registration alone does not make it eligible.
    const orderPath = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
    const v9 = JSON.parse(readFileSync(orderPath, "utf8"));
    v9.evidence.find((t: { id: string }) => t.id === "g4-frac-obj4-hw-practice").timing = "END_OF_LESSON";
    const v9plan = validatePackagePlan(buildGovernedOrder({ orderPath, repositoryCommit: "0".repeat(40), orderBytes: JSON.stringify(v9) }).blueprint as never);
    expect(v9plan.deliveryPending).toEqual(["D-RET:g4-frac-obj4-hw-practice"]);
    expect(isPlanLiveEligible(v9plan)).toBe(false);
  });
});

describe("live CLI wiring", () => {
  it("S3 refuses BEFORE any allocation claim, spend ledger or paid call", async () => {
    const { readFileSync } = await import("node:fs");
    const file = readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8");
    const src = file.slice(file.indexOf("export async function runLiveCli("));
    expect(src.length).toBeGreaterThan(500); // inside the live run body only (authorizeLiveRun is also defined earlier in the file)
    const refusal = src.indexOf("factory_output_not_protected");
    expect(refusal).toBeGreaterThan(0);
    for (const later of ["authorizeLiveRun(options", "initializeSpendLedger(ledgerPath", "runModelFactory({"]) expect(src.indexOf(later)).toBeGreaterThan(refusal);
  });
  it("every S-gate is a stage of the run (S6 via finalizeRunAdmission on the real summary)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8");
    for (const stage of ["SAFETY_S2_PROTECTED_RESOURCES: protectedResources.status", "SAFETY_S3_OUTPUT_CONTAINMENT: containment.status",
      "SAFETY_S5_BLIND_VERIFICATION: blindVerification.status"]) expect(src).toContain(stage);
    expect(src).toMatch(/const summary = finalizeRunAdmission\(\{[\s\S]*\}, factory\);/);
  });
});
