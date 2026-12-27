import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";

/**
 * Atlas factory REVISE #4 (b9eb6850/a05852bb): ONE durable owner-budget claim scope across runs, worktrees and allocation-file
 * versions. The pilot balance is a single sealed journal at a CANONICAL location resolved through git's common directory, so
 * every worktree of this repository addresses the same file. It is never created implicitly (an explicit owner/CoS init),
 * its cap is fixed at the owner's $50, an allocation id can be claimed only once, and a CLAIMED or UNKNOWN charge counts at
 * its full reservation until SETTLED with an actual amount. Concurrent claims (any process, any checkout) serialize on a
 * lock directory; a claim that would exceed the cap is refused before any key is read or any call is made.
 */
export const PILOT_CAP_USD = 50;
/**
 * Owner approvals with a ceiling of their own, below the pilot total (Atlas REVISE of 63c307dd, 2026-12-26). The ceiling is
 * cumulative over every run and allocation file that names the approval. Every run needs an entry here, so a new or
 * misspelled approval buys nothing until the owner's amount is written down in reviewed code.
 */
export type ApprovalScope = "LESSON_PRACTICE" | "FULL_PACKAGE";
export type ApprovalCeilings = Readonly<Record<string, { capUsd: number; orderId: string; scope: ApprovalScope }>>;
export const APPROVAL_CEILINGS: ApprovalCeilings = Object.freeze({
  "OWNER-PRACTICE-20261225": { capUsd: 1, orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1", scope: "LESSON_PRACTICE" },
  // Owner, 2026-12-27: one full package, more than $5 allowed, less wanted. $25 is also the limit of one run.
  "OWNER-FULL-PACKAGE-20261227": { capUsd: 25, orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1", scope: "FULL_PACKAGE" },
});
export const PILOT_BALANCE_SCHEMA = "factory-pilot-balance/1.0.0" as const;
type ClaimStatus = "CLAIMED" | "SETTLED" | "UNKNOWN";
export type PilotClaim = { allocationId: string; approvalId: string; orderId: string; sourceCommit: string; maxUsd: number;
  status: ClaimStatus; actualUsd: number | null; claimedAt: string; settledAt: string | null };
export type PilotBalance = { schemaVersion: typeof PILOT_BALANCE_SCHEMA; capUsd: number; claims: PilotClaim[]; hash: string };

class PilotBalanceError extends Error {}
const fail = (code: string): never => { throw new PilotBalanceError(`factory_pilot_${code}`); };
const seal = (b: Omit<PilotBalance, "hash">): PilotBalance => ({ ...b, hash: createHash("sha256").update(canonicalizeJson(b)).digest("hex") });

/** The canonical journal path: <main checkout>/artifacts/factory-live/pilot-balance.json, the same from every worktree. */
export function canonicalPilotBalancePath(cwd: string = process.cwd()): string {
  const common = execFileSync("git", ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  return path.join(path.dirname(common), "artifacts", "factory-live", "pilot-balance.json");
}

/** Committed charge: SETTLED counts its actual amount; CLAIMED and UNKNOWN count the full reservation. */
export function committedUsd(b: Pick<PilotBalance, "claims">): number {
  return b.claims.reduce((n, c) => n + (c.status === "SETTLED" ? (c.actualUsd ?? c.maxUsd) : c.maxUsd), 0);
}

export function readPilotBalance(file: string): PilotBalance {
  let raw: PilotBalance;
  try { raw = JSON.parse(readFileSync(file, "utf8")); } catch { return fail("balance_missing_or_unreadable"); }
  const { hash, ...body } = raw;
  if (!hash || seal(body).hash !== hash) fail("balance_integrity");
  if (raw.schemaVersion !== PILOT_BALANCE_SCHEMA || raw.capUsd !== PILOT_CAP_USD || !Array.isArray(raw.claims)) fail("balance_invalid");
  if (new Set(raw.claims.map((c) => c.allocationId)).size !== raw.claims.length) fail("balance_invalid");
  if (committedUsd(raw) > PILOT_CAP_USD + 1e-9) fail("balance_over_cap");
  return raw;
}

function writeSealed(file: string, b: Omit<PilotBalance, "hash">) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(seal(b)) + "\n", { flag: "wx", mode: 0o600 });
    const fd = openSync(tmp, "r+"); try { fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, file);
  } finally { try { unlinkSync(tmp); } catch { /* already renamed */ } }
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Serializes every mutation across processes/checkouts. A stale lock is NEVER stolen: it fails closed for the operator. */
function withLock<T>(file: string, change: (b: PilotBalance) => T, waitMs = 10_000): T {
  const lock = `${file}.lock`;
  const started = Date.now();
  for (;;) {
    try { mkdirSync(lock); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") fail("balance_missing_or_unreadable"); // its folder is not there
      // No age: the lock was just released, or it cannot be read. Either way the wait below is limited.
      let age = 0; try { age = Date.now() - statSync(lock).mtimeMs; } catch { /* try again */ }
      if (age > 60_000) fail("balance_lock_stale");
      if (Date.now() - started > waitMs) fail("balance_busy");
      sleep(25);
    }
  }
  try {
    const b = readPilotBalance(file);
    const out = change(b);
    const { hash: _hash, ...body } = b;
    writeSealed(file, body);
    return out;
  } finally { rmdirSync(lock); }
}

/** Explicit, one-time initialization (owner/CoS action). Refuses if the journal already exists anywhere it is addressed. */
export function initializePilotBalance(file: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(seal({ schemaVersion: PILOT_BALANCE_SCHEMA, capUsd: PILOT_CAP_USD, claims: [] })) + "\n", { flag: "wx", mode: 0o600 });
}

/** Claims an allocation against its approval's ceiling and the cumulative $50 pilot balance, before any key load or provider call. */
export function claimPilotBudget(file: string, input: { allocationId: string; approvalId: string; orderId: string; sourceCommit: string; maxUsd: number; scope: ApprovalScope; now?: Date }, ceilings: ApprovalCeilings = APPROVAL_CEILINGS) {
  if (!Number.isFinite(input.maxUsd) || input.maxUsd <= 0) fail("claim_invalid");
  const ceiling = Object.hasOwn(ceilings, input.approvalId) ? ceilings[input.approvalId] : fail("approval_unknown");
  if (ceiling.scope !== input.scope || ceiling.orderId !== input.orderId) fail("approval_scope_mismatch");
  return withLock(file, (b) => {
    if (b.claims.some((c) => c.allocationId === input.allocationId)) fail("allocation_already_claimed");
    if (committedUsd(b) + input.maxUsd > PILOT_CAP_USD + 1e-9) fail("budget_exhausted");
    if (committedUsd({ claims: b.claims.filter((c) => c.approvalId === input.approvalId) }) + input.maxUsd > ceiling.capUsd + 1e-9) fail("approval_exhausted");
    b.claims.push({ allocationId: input.allocationId, approvalId: input.approvalId, orderId: input.orderId, sourceCommit: input.sourceCommit,
      maxUsd: input.maxUsd, status: "CLAIMED", actualUsd: null, claimedAt: (input.now ?? new Date()).toISOString(), settledAt: null });
    return { remainingUsd: PILOT_CAP_USD - committedUsd(b) };
  });
}

/** Settles a claim: SETTLED with the actual spend, or UNKNOWN (the full reservation keeps counting). Never released. */
export function settlePilotClaim(file: string, allocationId: string, outcome: { status: "SETTLED"; actualUsd: number } | { status: "UNKNOWN" }, now: Date = new Date()) {
  return withLock(file, (b) => {
    const claim = b.claims.find((c) => c.allocationId === allocationId);
    if (!claim) return fail("claim_missing");
    if (claim.status !== "CLAIMED") fail("claim_already_settled");
    if (outcome.status === "SETTLED") {
      if (!Number.isFinite(outcome.actualUsd) || outcome.actualUsd < 0 || outcome.actualUsd > claim.maxUsd + 1e-9) fail("settlement_invalid");
      claim.actualUsd = outcome.actualUsd;
    }
    claim.status = outcome.status;
    claim.settledAt = now.toISOString();
    return { remainingUsd: PILOT_CAP_USD - committedUsd(b) };
  });
}
