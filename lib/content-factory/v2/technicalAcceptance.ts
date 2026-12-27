import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Atlas factory REVISE #1 (b9eb6850): the live path requires EXACT Atlas technical acceptance before any key is loaded.
 * The registry records acceptance as { status: "ATLAS_PASS", reviewedSourceCommit, verdict: { path, sha256 } }; a bare
 * "ATLAS_PASS" or "PENDING_ATLAS" opens nothing. Recording the acceptance is itself a commit, so the running commit may
 * differ from the reviewed one, but ONLY by the acceptance records: the reviewed commit must be an ancestor of the running
 * commit and every path changed since must be the registry, the allocation file or the verdict itself. Anything else is
 * unreviewed code (stale acceptance).
 */
export const ACCEPTANCE_RECORD_PATHS = ["curriculum/factory-orders/reviewed-orders.json", "curriculum/factory-orders/live-allocations.json"] as const;
export type TechnicalAcceptance = { status: "ATLAS_PASS"; reviewedSourceCommit: string; verdict: { path: string; sha256: string } };

const fail = (code: string): never => { throw new Error(`factory_live_technical_acceptance_${code}`); };

/** Default: paths changed between the reviewed commit and HEAD; refuses when the reviewed commit is not an ancestor. */
export function gitChangedPathsSince(base: string, cwd: string = process.cwd()): string[] {
  try { execFileSync("git", ["-C", cwd, "merge-base", "--is-ancestor", base, "HEAD"], { stdio: "ignore" }); } catch { return fail("not_ancestor"); }
  return execFileSync("git", ["-C", cwd, "diff", "--name-only", base, "HEAD"], { encoding: "utf8" }).split("\n").map((l) => l.trim()).filter(Boolean);
}

function isBoundPass(value: unknown): value is TechnicalAcceptance {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>, verdict = v.verdict as Record<string, unknown> | undefined;
  return v.status === "ATLAS_PASS" && typeof v.reviewedSourceCommit === "string" && /^[a-f0-9]{40}$/.test(v.reviewedSourceCommit)
    && !!verdict && typeof verdict.path === "string" && verdict.path.startsWith("artifacts/v4-coordination/") && !verdict.path.includes("..")
    && typeof verdict.sha256 === "string" && /^[a-f0-9]{64}$/.test(verdict.sha256);
}

export function assertTechnicalAcceptance(technical: unknown, input: { repositoryCommit: string; cwd?: string; changedPathsSince?: (base: string) => string[] }) {
  if (!isBoundPass(technical)) return fail("missing");
  const cwd = input.cwd ?? process.cwd();
  const file = path.join(cwd, technical.verdict.path);
  if (!existsSync(file)) fail("verdict_missing");
  const bytes = readFileSync(file);
  if (createHash("sha256").update(bytes).digest("hex") !== technical.verdict.sha256) fail("verdict_mismatch");
  if (!bytes.toString("utf8").includes(technical.reviewedSourceCommit)) fail("verdict_unbound");
  if (technical.reviewedSourceCommit !== input.repositoryCommit) {
    const allowed = new Set<string>([...ACCEPTANCE_RECORD_PATHS, technical.verdict.path]);
    const changed = (input.changedPathsSince ?? ((base) => gitChangedPathsSince(base, cwd)))(technical.reviewedSourceCommit);
    const unreviewed = changed.filter((p) => !allowed.has(p));
    if (unreviewed.length) fail(`stale:${unreviewed.slice(0, 3).join(",")}`);
  }
  return technical;
}
