/**
 * C7 REFERENCE PACKAGE (owner 12-14; T2 D4): sample AR1 content run through the REAL factory path
 * (buildGovernedOrder -> runModelFactory with mock transport -> strict validators, C9 sealing, package check) and the
 * C5 completeness checks. provenance FIXTURE throughout: a passing reference package is NOT evidence of AI generation.
 */
import { describe, expect, it } from "vitest";
import { runReference } from "./fixtures/factory/reference/runReference";
import { checkAssessmentCompleteness, checkExampleIndependence, checkLessonCompleteness, checkPackageAnswerPositions, checkSubstantiveCompleteness, completenessEvidence, lessonExampleUnits, type LiveItem } from "@/lib/content-factory/v2/completeness";
import { evaluateV4Standard } from "@/lib/curriculum/v4/standard";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { AR1_REQUIRED_TERMS } from "./fixtures/factory/reference/ar1LessonScenes";

/** The 17 keyed reference items with their answers (same derivation as the C5 example-independence test). */
const LIVE: LiveItem[] = Object.entries(AR1_REFERENCE_AUTHORED).flatMap(([task, items]) => items.flatMap((a, i): LiveItem[] => {
  const k = a.key as { kind: string; acceptedAnswers?: string[]; key?: { value: number }; correctOptionId?: string };
  const answers = k.kind === "SHORT_CONSTRUCTED" ? k.acceptedAnswers! : k.kind === "NUMERIC" ? [String(k.key!.value)]
    : k.kind === "SINGLE_SELECT" ? [a.options!.find((o) => o.optionId === k.correctOptionId)!.text] : [];
  return answers.length ? [{ itemId: `${task}#${i + 1}`, text: `${a.prompt} ${a.context ?? ""}`, answers }] : [];
}));

describe("C7 reference package: items and teacher documents", () => {
  it("all 19 reference tasks: 17 keyed items solved blind, 2 rubric items reviewed, every assessment passes C5", async () => {
    const { blueprint, proof } = await runReference();
    const check = proof.packageCheck as unknown as { counts: { keyedSolved: number; rubricReviewed: number }; problems: string[] };
    expect(check.counts).toMatchObject({ keyedSolved: 17, rubricReviewed: 2 });
    // Items AND documents: no problem of any kind (teacher guide, answer key, rubric all present and complete).
    expect(check.problems).toEqual([]);
    expect(blueprint.assessmentPlan.filter((t) => t.itemIds.length).reduce((n, t) => n + t.itemIds.length, 0)).toBe(19);
    const governed = new Set(blueprint.misconceptions.map((m) => m.id));
    const assessments = proof.result.artifacts.filter((a) => a.payload.kind === "ASSESSMENT");
    expect(assessments.length).toBe(7);
    const findings = Object.fromEntries(assessments.map((a) => [a.id, checkAssessmentCompleteness(a.id, a.payload as never, governed).map((f) => `${f.rule}:${f.result}:${f.path}:${f.evidence}`)]));
    expect(findings).toEqual(Object.fromEntries(assessments.map((a) => [a.id, []])));
    expect(checkPackageAnswerPositions(assessments.map((a) => ({ resourceId: a.id, payload: a.payload as never })))).toEqual([]);
  });
  it("the three teacher documents are substantively COMPLETE (no placeholder, deferral, filler or unresolved reference)", async () => {
    const { blueprint, proof } = await runReference();
    const docs = proof.result.artifacts.filter((a) => a.payload.kind === "DOCUMENT");
    expect(docs.map((d) => d.id).sort()).toEqual(["g4-frac-obj4-answer-key", "g4-frac-obj4-rubric", "g4-frac-obj4-teacher-guide"]);
    const known = new Map(blueprint.resources.map((r) => [r.id, { kind: r.kind, version: "1.0.0" }]));
    for (const d of docs) expect({ id: d.id, ...completenessEvidence(checkSubstantiveCompleteness({ resourceId: d.id, payload: d.payload, knownIds: known } as never)) }).toEqual({ id: d.id, complete: true, codes: [] });
  });
  it("reference LESSON as a full candidate: through the real lesson path, V4 standard clean, C5 complete, no live item disclosed", async () => {
    const { proof } = await runReference();
    const lesson = proof.result.artifacts.find((a) => a.payload.kind === "LESSON")!;
    const candidate = (lesson.payload as { candidate: Parameters<typeof evaluateV4Standard>[0] }).candidate;
    expect(candidate.title).toBe("Sample lesson: fractions of a set");
    expect(JSON.stringify(candidate)).not.toMatch(/STRUCTURAL MOCK|multipl(y|ication) template/i);
    const report = evaluateV4Standard(candidate, { subject: "Mathematics", grade: 4 });
    expect(report.problems.filter((p) => p.severity !== "ADVISORY").map((p) => `${p.code}:${p.sceneId ?? ""}:${p.detail}`)).toEqual([]);
    expect(report.pattern.every((phase) => report.phases.some((p) => p.phase === phase))).toBe(true);
    expect(checkLessonCompleteness(lesson.id, candidate as never, { requiredTerms: AR1_REQUIRED_TERMS, minWorkedExamples: 2, minGuidedAttempts: 2 })).toEqual([]);
    expect(LIVE.length).toBe(17);
    expect(checkExampleIndependence(lesson.id, lessonExampleUnits(candidate.scenes as never), LIVE)).toEqual([]);
  });
});
