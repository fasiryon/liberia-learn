/**
 * C3 (first paid canary, 2026-12-14): exact, content-free generation diagnostics for the live summary.
 *
 * canary-1 reported `failure: null` while GENERATE failed, because only a thrown error set `failure`; the factory had
 * returned status FAILED instead. These diagnostics state the factory status, each failed role attempt with its
 * validation CODES (never model content), how many model responses were retained, and the owner's four outcome
 * states for every planned resource (owner 2026-12-14):
 *   PLANNED   - the resource is required by the blueprint but no artifact exists;
 *   GENERATED - an artifact exists (structurally valid). Never treated as complete;
 *   COMPLETE  - all substantive content and dependencies verified (requires the C5 completeness evidence);
 *   ACCEPTED  - passed the independent reviews. A factory run can NEVER set this.
 * Until C5 completeness checks exist, no resource can be COMPLETE: the reason is stated, not implied.
 */
export const OUTCOME_STATES = ["PLANNED", "GENERATED", "COMPLETE", "ACCEPTED"] as const;
export type OutcomeState = (typeof OUTCOME_STATES)[number];

type EventLike = { role: string; attempt: number; status: string; error: string | null };
type ResourceLike = { id: string; kind: string; role: string; audience: string };
type ArtifactLike = { id: string; version: string; contentHash: string };

export type CompletenessEvidence = (artifact: ArtifactLike) => { complete: boolean; codes: string[] } | null;

// T1 F2: C2 codes carry paths and resource ids (e.g. `schema_too_small@resources:<id>`, `seal_field_authored:items[0].itemHash:<id>`);
// `@`, `[` and `]` are allowed. Spaces, quotes, slashes and other value-bearing characters still cause withholding.
const CODE = /^[A-Za-z0-9_:.@\[\]\-]{1,160}$/;
const KEY = /^[A-Za-z0-9_]{1,64}$/;

/** Validation codes and offending key NAMES only. Anything else (free text, values) is withheld. */
export function errorCodes(error: string | null): { codes: string[]; keys: string[] } {
  if (!error) return { codes: [], keys: [] };
  const codes = new Set<string>(), keys = new Set<string>();
  let issues: unknown = null;
  try { issues = JSON.parse(error); } catch { issues = null; }
  if (Array.isArray(issues)) {
    for (const issue of issues as Array<{ code?: unknown; keys?: unknown; path?: unknown }>) {
      const path = Array.isArray(issue.path) ? issue.path.filter((p) => typeof p === "string" || typeof p === "number").join(".") : "";
      const code = typeof issue.code === "string" ? `${issue.code}${path ? `@${path}` : ""}` : "unknown_issue";
      codes.add(CODE.test(code) ? code : "unknown_issue");
      if (Array.isArray(issue.keys)) for (const k of issue.keys) keys.add(typeof k === "string" && KEY.test(k) ? k : "[withheld]");
    }
  } else {
    for (const part of error.split(";").map((s) => s.trim()).filter(Boolean)) codes.add(CODE.test(part) ? part : "[withheld]");
  }
  return { codes: [...codes], keys: [...keys] };
}

export function generationDiagnostics(input: {
  status: string;
  events: readonly EventLike[];
  resources: readonly ResourceLike[];
  artifacts: readonly ArtifactLike[];
  responsesRetained: number;
  completeness?: CompletenessEvidence;
}) {
  const failures = input.events.filter((e) => e.error).map((e) => ({ role: e.role, attempt: e.attempt, status: e.status, ...errorCodes(e.error) }));
  const resources = input.resources.map((r) => {
    const artifact = input.artifacts.find((a) => a.id === r.id);
    if (!artifact) return { id: r.id, kind: r.kind, role: r.role, audience: r.audience, outcome: "PLANNED" as OutcomeState, reason: "no_artifact_generated" };
    const evidence = input.completeness?.(artifact) ?? null;
    if (!evidence) return { id: r.id, kind: r.kind, role: r.role, audience: r.audience, version: artifact.version, contentHash: artifact.contentHash,
      outcome: "GENERATED" as OutcomeState, reason: "completeness_checks_not_implemented" };
    return { id: r.id, kind: r.kind, role: r.role, audience: r.audience, version: artifact.version, contentHash: artifact.contentHash,
      outcome: (evidence.complete ? "COMPLETE" : "GENERATED") as OutcomeState, reason: evidence.complete ? "completeness_verified" : evidence.codes.join(";") || "incomplete" };
  });
  const lastFailure = failures.at(-1);
  return {
    factoryStatus: input.status,
    artifactsProduced: input.artifacts.length,
    responsesRetained: input.responsesRetained,
    failures,
    resources,
    counts: Object.fromEntries(OUTCOME_STATES.map((s) => [s, resources.filter((r) => r.outcome === s).length])) as Record<OutcomeState, number>,
    packageComplete: resources.length > 0 && resources.every((r) => r.outcome === "COMPLETE"),
    /** Set when the factory itself returned FAILED (it did not throw): names the role and its first code. */
    failureCode: input.status === "FAILED" ? `factory_generation_failed:${lastFailure?.role ?? "unknown"}:${lastFailure?.codes[0] ?? "unknown"}` : null,
  };
}
