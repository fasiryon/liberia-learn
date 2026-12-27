/**
 * Atlas factory REVISE #2 (b9eb6850): explicit, independently evidenced, version-bound checker/academic outcomes; absent,
 * failed or REVISE evidence must leave a run non-admissible, and packageCheck PASS is never described as age appropriateness
 * or answer protection. Uses the keyless G4 v2 full-package proof (mock providers): no key, no spend.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory, type ModelFactoryInput } from "@/lib/content-factory/v2/modelExecutors";
import { academicPanelOutcome, ageAppropriatenessOutcome, checkAnswerProtection } from "@/lib/content-factory/v2/admissionEvidence";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { g4Base } from "./fixtures/factory/contractCompletePackage";
import { mockProviders } from "./fixtures/factory/mockProviders";

const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as ModelFactoryInput["roleProviders"];
const proofOf = async () => { const b = contractCompletePlan(g4Base());
  return { b, proof: await runModelFactory({ manifestProvenance: "FIXTURE", blueprint: b, roleProviders, critiqueProvider: "grok", complete: mockProviders(b), recordedAt: "2026-11-13T00:00:00.000Z",
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } }) }; };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

describe("answer protection checker", () => {
  it("passes a clean package with a version-bound evidence hash", async () => {
    const { b, proof } = await proofOf();
    const out = checkAnswerProtection(b, proof.result.artifacts);
    expect(out).toMatchObject({ status: "PASS", checker: "factory-answer-protection", version: "1.0.0", findings: [] });
    expect(out.evidenceHash).toMatch(/^[a-f0-9]{64}$|^sha256:/);
  });
  it("fails when a protected answer is planted in a learner-visible lesson", async () => {
    const { b, proof } = await proofOf();
    const artifacts = clone(proof.result.artifacts);
    const assessment = artifacts.find((a: any) => a.payload.kind === "ASSESSMENT" && a.payload.specs.some((s: any) => s.modelAnswer || s.explanation))!;
    const spec: any = (assessment.payload as any).specs.find((s: any) => s.modelAnswer || s.explanation);
    const secret = String(spec.modelAnswer ?? spec.explanation);
    const lesson: any = artifacts.find((a: any) => a.payload.kind === "LESSON")!;
    lesson.payload.candidate.title = `${lesson.payload.candidate.title ?? ""} ${secret}`;
    const out = checkAnswerProtection(b, artifacts);
    expect(out.status).toBe("FAIL");
    expect(out.findings.some((f) => f.startsWith(`${lesson.id}:lesson:`))).toBe(true);
  });
});

describe("independent review outcomes", () => {
  it("all validated APPROVE with age PASS -> PASS; nothing ran -> NOT_RUN", async () => {
    const { proof } = await proofOf();
    expect(academicPanelOutcome(proof.reviewEvidence as never).status).toBe("PASS");
    expect(academicPanelOutcome([]).status).toBe("NOT_RUN");
    expect(ageAppropriatenessOutcome([]).status).toBe("NOT_RUN");
  });
  it("a synthetic REVISE recommendation is never admissible evidence", async () => {
    const { proof } = await proofOf();
    const ev: any = clone(proof.reviewEvidence);
    ev[0].reviews[0].parsed.recommendation = "RETURN_FOR_REVISION";
    expect(academicPanelOutcome(ev)).toMatchObject({ status: "REVISE" });
  });
  it("age appropriateness needs PASS from every review; CONCERN, NOT_APPLICABLE or missing -> REVISE", async () => {
    const { proof } = await proofOf();
    const base: any = clone(proof.reviewEvidence);
    for (const r of base[0].reviews) r.parsed.dimensions = { ...(r.parsed.dimensions ?? {}), age_appropriateness: { status: "PASS" } };
    expect(ageAppropriatenessOutcome(base).status).toBe("PASS");
    for (const bad of [{ status: "CONCERN" }, { status: "NOT_APPLICABLE" }, undefined]) {
      const ev: any = clone(base);
      if (bad) ev[0].reviews[0].parsed.dimensions.age_appropriateness = bad; else delete ev[0].reviews[0].parsed.dimensions.age_appropriateness;
      expect(ageAppropriatenessOutcome(ev).status).toBe("REVISE");
    }
  });
});

describe("live summary admissibility", () => {
  it("uses the explicit outcomes, requires every stage to be literally PASS, and no longer mirrors packageCheck as answer separation", () => {
    const src = readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8");
    const stages = src.slice(src.indexOf("const stages = {"), src.indexOf("const summary = finalizeRunAdmission({"));
    expect(stages).not.toContain("ACCURACY_AND_ANSWER_SEPARATION_CHECK");
    expect(stages).toContain("ANSWER_PROTECTION_CHECK: answerProtection.status");
    expect(stages).toContain("AGE_APPROPRIATENESS_REVIEW: age.status");
    expect(stages).toContain("AI_ACADEMIC_REVIEW_PANEL: panel.status");
    // Run-level admission moved into finalizeRunAdmission (CoS 2026-12-09, S2/S3/S5/S6): the same literal-PASS rule, plus S6 on the real summary.
    expect(src).toMatch(/const summary = finalizeRunAdmission\(\{/);
    // T1 P1 (12-09): EXACTLY the sealed REQUIRED_RUN_STAGES, each literally "PASS", no unknown key, no failure.
    const enforcers = readFileSync("lib/content-factory/v2/safetyEnforcers.ts", "utf8");
    expect(enforcers).toMatch(/admissibleForInternalAcceptance: findings\.length === 0/);
    expect(enforcers).toMatch(/else if \(stages\[key\] !== "PASS"\) findings\.push/);
    expect(enforcers).toMatch(/if \(!required\.has\(key\)\) findings\.push\(`stage_unknown:/);
  });
});
