/**
 * M1 C2 → C3 bridge (CoS request 12-14, gate wiring 12-15): per-resource completeness for the live summary. It DELEGATES to
 * CoS's packageCompleteness() (every C5 check composed in one place: substantive, assessment, package answer positions,
 * lesson completeness and example independence), so the C3 diagnostics and both eligibility gates read ONE verdict.
 * This module never decides a verdict itself and can only withhold COMPLETE, never grant it.
 */
import { packageCompleteness, type LessonRequirements, type PackageCompleteness } from "./packageCompleteness";
import type { CompletenessEvidence } from "./generationDiagnostics";
import type { UnitBlueprint } from "./blueprint";

/**
 * The package verdict for a run on `blueprint` that produced `artifacts`. `lesson` comes from the order's rules
 * (lessonRequirementsOf); null is passed through as "not supplied", so a planned LESSON is REJECTed, never passed.
 */
export function packageVerdict(blueprint: UnitBlueprint, artifacts: readonly unknown[], lesson: LessonRequirements | null): PackageCompleteness {
  return packageCompleteness({
    resources: blueprint.resources.map((r) => ({ id: r.id, kind: r.kind, dependsOn: r.dependsOn })),
    version: blueprint.version,
    artifacts: artifacts as never,
    // Exact echoes of the plan's own objective statements are FILLER, not instruction.
    planStatements: blueprint.objectives.map((o) => o.statement),
    // Misconception ids an assessment cites must be ones the plan governs.
    governedMisconceptionIds: new Set(blueprint.misconceptions.map((m) => m.id)),
    ...(lesson ? { lesson } : {}),
  });
}

/** C3's CompletenessEvidence callback over an already computed verdict. Unplanned artifacts get none (null). */
export function completenessCallback(verdict: Pick<PackageCompleteness, "resources">): CompletenessEvidence {
  return (artifact) => verdict.resources[artifact.id] ?? null;
}

/** Gate 1 (CoS 12-15, T2 D4): live eligibility also requires the package to be COMPLETE. Only a literal true passes. */
export const liveEligibleWith = (planAndCheckEligible: boolean, verdict: Pick<PackageCompleteness, "packageComplete">) =>
  planAndCheckEligible === true && verdict.packageComplete === true;

/** Gate 2: the required PACKAGE_COMPLETENESS run stage. No verdict (no factory) is NOT_RUN, which admission refuses. */
export const packageCompletenessStage = (verdict: Pick<PackageCompleteness, "packageComplete"> | null): "PASS" | "FAIL" | "NOT_RUN" =>
  verdict === null ? "NOT_RUN" : verdict.packageComplete === true ? "PASS" : "FAIL";

/** C3's CompletenessEvidence callback for a run on `blueprint` that produced `artifacts`. */
export function resourceCompleteness(blueprint: UnitBlueprint, artifacts: readonly unknown[], lesson: LessonRequirements | null): CompletenessEvidence {
  return completenessCallback(packageVerdict(blueprint, artifacts, lesson));
}
