import { assertLearnerSafe, projectItemForLearner, protectedStrings } from "@/lib/assessment/v2/projection";
import { digest, type UnitBlueprint } from "./blueprint";
import { pairsOf } from "./packageCheck";
import type { FactoryArtifact } from "./types";

/**
 * Atlas factory REVISE #2 (b9eb6850): explicit, independently evidenced and version-bound outcomes for the checks a live run
 * must pass before its output is admissible for internal acceptance. packageCheck PASS is NOT described as age
 * appropriateness or answer protection. Each outcome is PASS, FAIL/REVISE or NOT_RUN, and only PASS counts: an absent,
 * failed or REVISE outcome always leaves the run non-admissible.
 */
export type OutcomeStatus = "PASS" | "FAIL" | "REVISE" | "NOT_RUN";
export type CheckOutcome = Readonly<{ status: OutcomeStatus; checker: string; version: string; evidenceHash: string | null; findings: readonly string[] }>;

export const ANSWER_PROTECTION_CHECKER = { id: "factory-answer-protection", version: "1.0.0" } as const;
export const AGE_REVIEW_OUTCOME = { id: "factory-age-appropriateness-review", version: "1.0.0", dimension: "age_appropriateness" } as const;
export const ACADEMIC_PANEL_OUTCOME = { id: "factory-ai-academic-panel", version: "1.0.0" } as const;

/**
 * Deterministic answer protection: no protected string (key, model answer, rubric descriptor, correctness feedback, as
 * defined by Assessment V2 protectedStrings) and no leak-named field may appear on ANY learner-visible surface: lesson
 * candidates, activities, learner-audience documents and the learner projection of every item.
 */
export function checkAnswerProtection(blueprint: Pick<UnitBlueprint, "resources">, artifacts: readonly FactoryArtifact[]): CheckOutcome {
  const pairs = pairsOf(artifacts);
  const secrets = protectedStrings(pairs.map((p) => p.item), pairs.flatMap((p) => p.spec ? [p.spec] : []));
  const audience = new Map(blueprint.resources.map((r) => [r.id, r.audience]));
  const surfaces: { where: string; value: unknown }[] = [];
  for (const artifact of artifacts) {
    const p = artifact.payload;
    if (p.kind === "LESSON") surfaces.push({ where: `${artifact.id}:lesson`, value: p.candidate });
    else if (p.kind === "ACTIVITY") surfaces.push({ where: `${artifact.id}:activity`, value: p.definition });
    else if (p.kind === "DOCUMENT" && audience.get(artifact.id) === "LEARNER")
      surfaces.push({ where: `${artifact.id}:document`, value: { title: p.title, sections: p.sections, textAlternative: p.textAlternative, offlineInstructions: p.offlineInstructions } });
  }
  for (const { artifact, item } of pairs)
    surfaces.push({ where: `${artifact.id}:${item.itemId}`, value: projectItemForLearner(item, { attemptId: "answer-protection-check", points: 1, independent: true }) });
  const findings: string[] = [];
  for (const s of surfaces) {
    try { assertLearnerSafe(s.value, secrets); } catch (e) { findings.push(`${s.where}:${(e as Error).message}`); }
  }
  return Object.freeze({ status: findings.length ? "FAIL" : "PASS", checker: ANSWER_PROTECTION_CHECKER.id, version: ANSWER_PROTECTION_CHECKER.version,
    evidenceHash: digest(`${ANSWER_PROTECTION_CHECKER.id}@${ANSWER_PROTECTION_CHECKER.version}`, { artifacts: artifacts.map((a) => a.contentHash), surfaces: surfaces.length, secrets: secrets.length, findings }),
    findings: Object.freeze(findings) });
}

type PanelReview = { agentKey: string; provider: string; model: string; promptHash: string;
  parsed: { recommendation: string; dimensions?: Record<string, { status: string } | undefined> }; validation: { passed: boolean } };
type PanelEvidence = { reviews: readonly PanelReview[] };

const bound = (reviews: readonly PanelReview[]) => reviews.map((r) => ({ agentKey: r.agentKey, provider: r.provider, model: r.model, promptHash: r.promptHash }));

/** The independent AI panel as a whole: PASS only when exactly one panel ran and EVERY review is a validated APPROVE. */
export function academicPanelOutcome(evidence: readonly PanelEvidence[]): CheckOutcome {
  const base = { checker: ACADEMIC_PANEL_OUTCOME.id, version: ACADEMIC_PANEL_OUTCOME.version };
  if (evidence.length !== 1 || evidence[0].reviews.length === 0) return Object.freeze({ ...base, status: "NOT_RUN", evidenceHash: null, findings: Object.freeze([]) });
  const reviews = evidence[0].reviews;
  const findings = reviews.filter((r) => !(r.validation.passed && r.parsed.recommendation === "APPROVE")).map((r) => `${r.agentKey}:${r.parsed.recommendation}`);
  return Object.freeze({ ...base, status: findings.length ? "REVISE" : "PASS", findings: Object.freeze(findings),
    evidenceHash: digest(`${base.checker}@${base.version}`, { reviews: bound(reviews), recommendations: reviews.map((r) => r.parsed.recommendation) }) });
}

/** Age appropriateness from the independent panel: every review must rate the dimension PASS (NOT_APPLICABLE is not a pass). */
export function ageAppropriatenessOutcome(evidence: readonly PanelEvidence[]): CheckOutcome {
  const base = { checker: AGE_REVIEW_OUTCOME.id, version: AGE_REVIEW_OUTCOME.version };
  if (evidence.length !== 1 || evidence[0].reviews.length === 0) return Object.freeze({ ...base, status: "NOT_RUN", evidenceHash: null, findings: Object.freeze([]) });
  const reviews = evidence[0].reviews;
  const statusOf = (r: PanelReview) => r.parsed.dimensions && Object.hasOwn(r.parsed.dimensions, AGE_REVIEW_OUTCOME.dimension) ? r.parsed.dimensions[AGE_REVIEW_OUTCOME.dimension]?.status ?? "MISSING" : "MISSING";
  const findings = reviews.filter((r) => statusOf(r) !== "PASS").map((r) => `${r.agentKey}:${statusOf(r)}`);
  return Object.freeze({ ...base, status: findings.length ? "REVISE" : "PASS", findings: Object.freeze(findings),
    evidenceHash: digest(`${base.checker}@${base.version}`, { reviews: bound(reviews), statuses: reviews.map(statusOf) }) });
}
