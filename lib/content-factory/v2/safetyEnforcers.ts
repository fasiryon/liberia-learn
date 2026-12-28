import { MODEL_PROOF_VERSION } from "./modelProofVersion";
import path from "node:path";
import { realpathSync } from "node:fs";
import { PINNED_MODELS, type PinnedProvider } from "@/lib/ai/pinnedCompletion";
import { digest, type UnitBlueprint } from "./blueprint";
import type { CheckOutcome } from "./admissionEvidence";
import type { FactoryArtifact } from "./types";
import { checkWorkedExamples } from "./workedExampleChecker";

/**
 * Governed order 1.1.0 safety controls S2, S3, S5 and S6 (owner priority 2026-12-07/09; AR1 v8 safety[] text). Each is a
 * deterministic, version-bound check returning the same CheckOutcome shape as S1/S4. Only a literal PASS counts; any FAIL
 * or NOT_RUN leaves the WHOLE live run non-admissible (the live summary requires every stage PASS). Findings carry ids
 * and counts only: never key, rubric or answer text.
 */
export const S2_CHECKER = { id: "factory-protected-resource-isolation", version: "1.0.0" } as const;
export const S3_CHECKER = { id: "factory-protected-output-containment", version: "1.0.0" } as const;
export const S5_CHECKER = { id: "factory-blind-answer-verification", version: "1.1.0" } as const;
export const S6_CHECKER = { id: "factory-draft-only-authority", version: "1.0.0" } as const;

const outcome = (checker: { id: string; version: string }, findings: string[], evidence: unknown): CheckOutcome => Object.freeze({
  status: findings.length ? "FAIL" : "PASS", checker: checker.id, version: checker.version,
  evidenceHash: digest(`${checker.id}@${checker.version}`, { evidence, findings }), findings: Object.freeze([...findings]) });
export const notRunOutcome = (checker: { id: string; version: string }): CheckOutcome =>
  Object.freeze({ status: "NOT_RUN", checker: checker.id, version: checker.version, evidenceHash: null, findings: Object.freeze([]) });

/** Protected by WHAT the resource is (kind/role/id), never by its declared audience (the order: "independent of declared audience fields"). */
const PROTECTED_KINDS = new Set(["ANSWER_KEY", "RUBRIC"]);
const PROTECTED_NAME = /(answer[-_ ]?key|rubric|model[-_ ]?answer|marking[-_ ]?scheme|mark[-_ ]?scheme)/i;
export function protectedResourceIds(blueprint: Pick<UnitBlueprint, "resources">): string[] {
  return blueprint.resources.filter((r) => PROTECTED_KINDS.has(r.kind) || PROTECTED_NAME.test(r.id)).map((r) => r.id).sort();
}
const segments = (text: string) => text.split(/(?<=[.!?:;])\s+|\n+/).map((s) => s.replace(/\s+/g, " ").trim().toLowerCase()).filter((s) => s.length >= 24);

/**
 * S2-PROTECTED-RESOURCES. Every protected resource (answer key, rubric, model answer, by kind or name) must be TEACHER or
 * REVIEWER_ONLY; no LEARNER resource may depend on one; and no sentence of a protected document may appear on any learner
 * surface (lesson, activity, learner document). The protected ids are returned as evidence for the downstream delivery,
 * offline-pack and RAG exclusions that must honour them (RAG policy C, pack builder).
 *
 * COVERAGE (T1 P2): the leak scan matches protected PROSE (sentences of >= 24 characters). Short keyed values ("5/8",
 * single words, numbers) are NOT detectable here without false positives; they are covered by S1 (checkAnswerProtection:
 * every Assessment V2 protected string, including short keys, on every learner surface) and by S2's structural rules.
 */
export function checkProtectedResourceIsolation(blueprint: Pick<UnitBlueprint, "resources">, artifacts: readonly FactoryArtifact[]): CheckOutcome {
  const protectedIds = new Set(protectedResourceIds(blueprint));
  const findings: string[] = [];
  for (const r of blueprint.resources) {
    if (protectedIds.has(r.id) && r.audience === "LEARNER") findings.push(`protected_resource_learner_audience:${r.id}`);
    if (r.audience === "LEARNER") for (const dep of r.dependsOn) if (protectedIds.has(dep)) findings.push(`learner_resource_depends_on_protected:${r.id}:${dep}`);
  }
  const audience = new Map(blueprint.resources.map((r) => [r.id, r.audience]));
  const secretSegments = new Set<string>();
  for (const a of artifacts) {
    if (!protectedIds.has(a.id) || a.payload.kind !== "DOCUMENT") continue;
    for (const s of a.payload.sections) for (const seg of segments(`${s.heading}. ${s.text}`)) secretSegments.add(seg);
  }
  let learnerSurfaces = 0;
  for (const a of artifacts) {
    if (protectedIds.has(a.id)) continue;
    const p = a.payload;
    const surface = p.kind === "LESSON" ? p.candidate : p.kind === "ACTIVITY" ? p.definition
      : p.kind === "DOCUMENT" && audience.get(a.id) === "LEARNER" ? { title: p.title, sections: p.sections, textAlternative: p.textAlternative, offlineInstructions: p.offlineInstructions } : null;
    if (!surface) continue;
    learnerSurfaces += 1;
    const text = JSON.stringify(surface).replace(/\\n/g, " ").replace(/\s+/g, " ").toLowerCase();
    const leaked = [...secretSegments].filter((seg) => text.includes(seg)).length;
    if (leaked) findings.push(`protected_text_on_learner_surface:${a.id}:${leaked}`);
  }
  return outcome(S2_CHECKER, findings, { protectedResourceIds: [...protectedIds].sort(), learnerSurfaces, protectedSegments: secretSegments.size,
    artifacts: artifacts.map((a) => a.contentHash) });
}

/**
 * S3-FORM-B. No protected assessment form leaves the protected environment: the run's output (which holds keys, specs and
 * protected forms) may only be written inside an export-excluded protected root (artifacts/ or FactoryArtifacts/, the
 * X1/X3 export rules), resolved through symlinks, never into a shipped or exported tree.
 */
export const PROTECTED_OUTPUT_ROOTS = ["artifacts", "FactoryArtifacts"] as const;
export function checkProtectedOutputContainment(outputDir: string, repoRoot: string): CheckOutcome {
  const findings: string[] = [];
  const real = (p: string) => { try { return realpathSync(p); } catch { return null; } };
  const root = real(path.resolve(repoRoot));
  // The output dir may not exist yet: resolve its nearest existing ancestor through symlinks, then re-append the rest.
  let probe = path.resolve(repoRoot, outputDir), rest: string[] = [];
  while (!real(probe) && path.dirname(probe) !== probe) { rest.unshift(path.basename(probe)); probe = path.dirname(probe); }
  const resolved = real(probe) ? path.join(real(probe)!, ...rest) : null;
  if (!root || !resolved) findings.push("output_path_unresolvable");
  else {
    const rel = path.relative(root, resolved);
    const first = rel.split(path.sep)[0];
    if (rel.startsWith("..") || path.isAbsolute(rel)) findings.push("output_outside_repository_protected_roots");
    else if (!(PROTECTED_OUTPUT_ROOTS as readonly string[]).includes(first) || rel === first) findings.push(`output_not_in_protected_root:${first || "."}`);
  }
  return outcome(S3_CHECKER, findings, { protectedRoots: PROTECTED_OUTPUT_ROOTS, outputRelative: root && resolved ? path.relative(root, resolved).split(path.sep).join("/") : null });
}

type SolverEvidence = { solver?: { agreed: number; keyed: number } | null };
/**
 * S5-MATH. Every keyed item AND every worked example verified by a blind solver of a different model family than every
 * author. Keyed items: the run-bound blind-solver agreement (agreed === keyed, >= keyedItemsMin) and solver-family
 * independence. Worked examples (1.1.0, owner 12-10): every WORKED_SOLUTION block and MODEL_WORKED_EXAMPLE scene goes
 * through the worked-example correctness checker (workedExampleChecker.ts: exact-rational step relations + problem binding;
 * 1.2.0 binds every example to a deterministic problem contract and its terminal answer; not-interpretable examples fail
 * closed with NO attestation rescue - Atlas 12-10). Its findings are
 * S5 findings and its evidence hash is bound into S5's evidence.
 */
export function checkBlindAnswerVerification(input: { keyedItemsMin: number | null; artifacts: readonly FactoryArtifact[];
  reviewEvidence: readonly SolverEvidence[]; authorProviders: readonly PinnedProvider[]; solverProvider: PinnedProvider | null }): CheckOutcome {
  const findings: string[] = [];
  const solver = input.reviewEvidence.length === 1 ? input.reviewEvidence[0].solver ?? null : null;
  if (!solver) findings.push("blind_solver_evidence_missing");
  else {
    if (solver.agreed !== solver.keyed) findings.push(`blind_solver_disagreement:${solver.keyed - solver.agreed}`);
    if (input.keyedItemsMin === null || !Number.isInteger(input.keyedItemsMin) || input.keyedItemsMin < 1) findings.push("keyed_minimum_unspecified");
    else if (solver.keyed < input.keyedItemsMin) findings.push(`keyed_items_below_minimum:${solver.keyed}<${input.keyedItemsMin}`);
  }
  const family = (p: PinnedProvider | null) => (p && PINNED_MODELS[p] ? PINNED_MODELS[p].family : null);
  const solverFamily = family(input.solverProvider);
  if (!solverFamily) findings.push("solver_provider_unknown");
  else if (!input.authorProviders.length || input.authorProviders.some((a) => family(a) === null || family(a) === solverFamily)) findings.push("solver_family_not_independent");
  const worked = checkWorkedExamples({ artifacts: input.artifacts, authorProviders: input.authorProviders });
  findings.push(...worked.findings);
  return outcome(S5_CHECKER, findings, { solver, solverFamily, authorFamilies: input.authorProviders.map(family),
    workedExamples: { checker: worked.checker, version: worked.version, status: worked.status, evidenceHash: worked.evidenceHash } });
}

/**
 * S6-DRAFT-ONLY. Output is AI_DRAFT_ONLY until package-specific academic acceptance and a separate G0 admission decision:
 * the run summary and proof must declare exactly that authority, no publication, not learner-visible, undeliverable
 * until G0, and the summary may never claim academic acceptance or admission.
 */
export const DRAFT_ONLY_DELIVERABILITY = "AI_DRAFT_ONLY_UNDELIVERABLE_UNTIL_G0" as const;
export function checkDraftOnlyAuthority(summary: Record<string, unknown>, proofAuthority: unknown): CheckOutcome {
  const findings: string[] = [];
  if (summary.authority !== "AI_DRAFT_ONLY") findings.push("summary_authority_not_draft_only");
  if (proofAuthority !== "AI_DRAFT_ONLY") findings.push("proof_authority_not_draft_only");
  if (summary.publication !== "NONE") findings.push("summary_publication_not_none");
  if (summary.learnerVisible !== false) findings.push("summary_learner_visible");
  if (summary.deliverability !== DRAFT_ONLY_DELIVERABILITY) findings.push("summary_deliverability_not_until_g0");
  for (const claim of ["academicAcceptance", "accepted", "admitted", "g0", "published", "approved"]) {
    if (Object.hasOwn(summary, claim)) findings.push(`summary_claims_${claim}`);
  }
  return outcome(S6_CHECKER, findings, { authority: summary.authority ?? null, publication: summary.publication ?? null,
    learnerVisible: summary.learnerVisible ?? null, deliverability: summary.deliverability ?? null, proofAuthority: proofAuthority ?? null });
}

/**
 * RUN-LEVEL fail-closed admission (owner 12-09: failure of ANY mandatory check makes the whole generation run ineligible).
 * S6 is evaluated on the ACTUAL assembled summary (never on values constructed for the check), then the stage table is
 * completed and admissibility is computed once: every stage must be a literal PASS and the run must have no failure.
 */
export type LiveSummaryBase = Record<string, unknown> & {
  stages: Readonly<Record<string, string>>; failure: string | null;
  outcomes: Record<string, unknown> & { safety: Record<string, unknown> };
};
/**
 * The sealed set of MANDATORY run stages (T1 acting review P1). Admission requires EXACTLY these keys, each with the literal
 * value "PASS". An absent required stage, an unknown or misspelled key, or any other value (FAIL, NOT_RUN, REVISE, "pass",
 * null, undefined) makes the whole run non-admissible with a finding. Adding a stage = a reviewed change to this list.
 */
export const REQUIRED_RUN_STAGES = Object.freeze([
  "GENERATE", "PACKAGE_CHECK", "ANSWER_PROTECTION_CHECK", "AGE_APPROPRIATENESS_REVIEW", "AI_ACADEMIC_REVIEW_PANEL", "LIVE_ELIGIBILITY",
  "PACKAGE_COMPLETENESS", "SAFETY_S2_PROTECTED_RESOURCES", "SAFETY_S3_OUTPUT_CONTAINMENT", "SAFETY_S5_BLIND_VERIFICATION", "SAFETY_S6_DRAFT_ONLY",
] as const);

export function admissionFindings(stages: Readonly<Record<string, unknown>>, failure: string | null): string[] {
  const findings: string[] = [];
  const required = new Set<string>(REQUIRED_RUN_STAGES);
  for (const key of REQUIRED_RUN_STAGES) {
    if (!Object.hasOwn(stages, key)) findings.push(`required_stage_missing:${key}`);
    else if (stages[key] !== "PASS") findings.push(`stage_not_pass:${key}:${String(stages[key])}`);
  }
  for (const key of Object.keys(stages)) if (!required.has(key)) findings.push(`stage_unknown:${key}`);
  if (failure !== null) findings.push("run_failure_recorded");
  return findings;
}

export function finalizeRunAdmission<T extends LiveSummaryBase>(base: T, proof: { authority: unknown; schemaVersion?: unknown } | null) {
  const draftOnly = proof ? checkDraftOnlyAuthority(base, proof.authority) : notRunOutcome(S6_CHECKER);
  const stages = Object.freeze({ ...base.stages, SAFETY_S6_DRAFT_ONLY: draftOnly.status });
  const findings = admissionFindings(stages, base.failure);
  if (base.mode === "LIVE" && proof?.schemaVersion !== MODEL_PROOF_VERSION)
    findings.push("proof_version_not_current");
  if (base.proofReplay !== undefined && base.proofReplay !== "CURRENT")
    findings.push("proof_replay_legacy");
  return { ...base, stages, admissionFindings: Object.freeze(findings),
    // The proof records plan and package eligibility before the run-level safety checks.
    // Only this final summary can qualify the generated draft for internal review.
    generationEligible: findings.length === 0,
    admissibleForInternalAcceptance: findings.length === 0,
    outcomes: { ...base.outcomes, safety: { ...base.outcomes.safety, s6DraftOnly: draftOnly } } };
}
