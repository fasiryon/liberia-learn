/**
 * Atlas factory REVISE #4: one durable $50 pilot balance across runs, worktrees and allocation-file versions, with
 * cross-checkout contention, restart and unknown-charge proof. Real files and real separate PROCESSES; no key, no spend.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalPilotBalancePath, claimPilotBudget, committedUsd, initializePilotBalance, readPilotBalance, settlePilotClaim, PILOT_CAP_USD } from "@/lib/content-factory/v2/pilotBalance";

const SHA = "a".repeat(40);
const fresh = () => { const f = path.join(mkdtempSync(path.join(tmpdir(), "t1-pilot-")), "pilot-balance.json"); initializePilotBalance(f); return f; };
/** A test approval as large as the pilot total, so these cases meet the $50 limit and not a ceiling of their own. */
const PILOT = { "OWNER-PILOT": { capUsd: PILOT_CAP_USD, orderId: "GO-X", scope: "FULL_PACKAGE" as const } };
const claim = (f: string, id: string, usd: number) => claimPilotBudget(f, { allocationId: id, approvalId: "OWNER-PILOT", orderId: "GO-X", sourceCommit: SHA, maxUsd: usd, scope: "FULL_PACKAGE" }, PILOT);

describe("canonical location", () => {
  it("every worktree of a repository resolves the SAME journal path, under the main checkout", () => {
    const repo = tempRepo(1);
    const wt = path.join(mkdtempSync(path.join(tmpdir(), "t1-wt-")), "wt");
    repo.run("worktree", "add", "-q", wt);
    const main = canonicalPilotBalancePath(repo.dir), linked = canonicalPilotBalancePath(wt);
    expect(linked).toBe(main);
    expect(path.resolve(main)).toBe(path.resolve(realpathSync(repo.dir), "artifacts", "factory-live", "pilot-balance.json"));
  });
});

describe("cumulative cap", () => {
  it("is fixed at $50 and is cumulative across allocations (any allocation-file version)", () => {
    expect(PILOT_CAP_USD).toBe(50);
    const f = fresh();
    claim(f, "A1", 25);
    claim(f, "A2", 20);
    expect(() => claim(f, "A3-from-a-new-allocation-file", 6)).toThrow("factory_pilot_budget_exhausted");
    expect(claim(f, "A4", 5).remainingUsd).toBe(0);
  });
  it("an allocation id can be claimed only once, from any checkout", () => {
    const f = fresh();
    claim(f, "A1", 5);
    expect(() => claim(f, "A1", 5)).toThrow("factory_pilot_allocation_already_claimed");
  });
  it("the journal is never created implicitly, and re-initialization is refused", () => {
    const missing = path.join(mkdtempSync(path.join(tmpdir(), "t1-pilot-")), "pilot-balance.json");
    expect(() => claim(missing, "A1", 5)).toThrow("factory_pilot_balance_missing_or_unreadable");
    const f = fresh();
    expect(() => initializePilotBalance(f)).toThrow();
  });
  it("a missing folder is refused at once, never waited for", () => {
    const missing = path.join(mkdtempSync(path.join(tmpdir(), "t1-pilot-")), "no-such-folder", "pilot-balance.json"), started = Date.now();
    expect(() => claim(missing, "A1", 5)).toThrow("factory_pilot_balance_missing_or_unreadable"); expect(Date.now() - started).toBeLessThan(2_000);
  }, 5_000);
  it("a tampered or re-capped journal is refused", () => {
    const f = fresh();
    claim(f, "A1", 5);
    const b = JSON.parse(require("node:fs").readFileSync(f, "utf8"));
    writeFileSync(f, JSON.stringify({ ...b, capUsd: 500 }));
    expect(() => claim(f, "A2", 5)).toThrow("factory_pilot_balance_integrity");
  });
});

describe("an approval with its own ceiling (Atlas REVISE of 63c307dd)", () => {
  const ORDER = "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1";
  const practise = (f: string, id: string, usd: number, extra: object = {}) =>
    claimPilotBudget(f, { allocationId: id, approvalId: "OWNER-PRACTICE-20261225", orderId: ORDER, sourceCommit: SHA, maxUsd: usd, scope: "LESSON_PRACTICE", ...extra });
  it("two files of $0.60 under one $1 approval cannot reserve $1.20", () => {
    const f = fresh(); practise(f, "P1", 0.6);
    expect(() => practise(f, "P2-from-another-file", 0.6, { sourceCommit: "b".repeat(40) })).toThrow("factory_pilot_approval_exhausted");
    practise(f, "P3", 0.4); // exactly $1
    expect(() => practise(f, "P4", 0.01)).toThrow("factory_pilot_approval_exhausted");
    expect(readPilotBalance(f).claims.map((c) => c.allocationId)).toEqual(["P1", "P3"]);
  });
  it("one row above $1 is refused, whatever its file declares", () => {
    expect(() => practise(fresh(), "P1", 1.01)).toThrow("factory_pilot_approval_exhausted");
  });
  it("a settled run counts its real cost; an unknown one keeps its full reservation", () => {
    const f = fresh(); practise(f, "P1", 0.5); practise(f, "P2", 0.5);
    settlePilotClaim(f, "P1", { status: "SETTLED", actualUsd: 0.1 }); settlePilotClaim(f, "P2", { status: "UNKNOWN" });
    expect(() => practise(f, "P3", 0.41)).toThrow("factory_pilot_approval_exhausted"); practise(f, "P4", 0.4);
  });
  it("it buys this order's lesson practice and nothing else, and practice needs a listed approval", () => {
    const f = fresh();
    expect(() => practise(f, "P1", 0.2, { orderId: "GO-OTHER" })).toThrow("factory_pilot_approval_scope_mismatch");
    expect(() => practise(f, "P1", 0.2, { scope: "FULL_PACKAGE" })).toThrow("factory_pilot_approval_scope_mismatch");
    for (const approvalId of ["OWNER-PRACTICE-20261226", "toString"]) expect(() => practise(f, "P1", 0.2, { approvalId })).toThrow("factory_pilot_approval_unknown");
    expect(readPilotBalance(f).claims).toEqual([]);
  });
  it("every approval still counts towards the $50 total", () => { const f = fresh(); claim(f, "A1", 25); practise(f, "P1", 1); claim(f, "A2", 24); expect(() => claim(f, "A3", 1)).toThrow("factory_pilot_budget_exhausted"); });
});

describe("a full package run has a listed approval too (T1, 27 Dec)", () => {
  const ORDER = "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1", APPROVAL = "OWNER-FULL-PACKAGE-20261227";
  const full = (f: string, id: string, usd: number, extra: object = {}) =>
    claimPilotBudget(f, { allocationId: id, approvalId: APPROVAL, orderId: ORDER, sourceCommit: SHA, maxUsd: usd, scope: "FULL_PACKAGE", ...extra });
  it("an unlisted approval buys nothing", () => {
    const f = fresh();
    for (const approvalId of ["OWNER-FULL-PACKAGE-20261228", "OWNER-PILOT", "toString", ""]) expect(() => full(f, "F1", 1, { approvalId })).toThrow("factory_pilot_approval_unknown");
    expect(readPilotBalance(f).claims).toEqual([]);
  });
  it("it buys full runs of its one order, never practice, and practice never buys it", () => {
    const f = fresh();
    expect(() => full(f, "F1", 1, { orderId: "GO-OTHER" })).toThrow("factory_pilot_approval_scope_mismatch");
    expect(() => full(f, "F1", 1, { scope: "LESSON_PRACTICE" })).toThrow("factory_pilot_approval_scope_mismatch");
    expect(() => full(f, "F1", 1, { approvalId: "OWNER-PRACTICE-20261225" })).toThrow("factory_pilot_approval_scope_mismatch");
    expect(readPilotBalance(f).claims).toEqual([]);
  });
  it("all its runs together stay within $25, also from another allocation file", () => {
    const f = fresh(); full(f, "F1", 5); settlePilotClaim(f, "F1", { status: "SETTLED", actualUsd: 2 });
    full(f, "F2", 5); settlePilotClaim(f, "F2", { status: "UNKNOWN" });
    expect(() => full(f, "F3", 18.01, { sourceCommit: "b".repeat(40) })).toThrow("factory_pilot_approval_exhausted");
    full(f, "F4", 18); expect(() => full(f, "F5", 0.01)).toThrow("factory_pilot_approval_exhausted");
  });
});

describe("restart and unknown charges", () => {
  it("claims survive a restart (re-read from disk) and keep counting", () => {
    const f = fresh();
    claim(f, "A1", 30);
    expect(committedUsd(readPilotBalance(f))).toBe(30); // a new process would read exactly this
    expect(() => claim(f, "A2", 25)).toThrow("factory_pilot_budget_exhausted");
  });
  it("an UNKNOWN outcome keeps the full reservation counted; SETTLED counts the actual spend", () => {
    const f = fresh();
    claim(f, "A1", 25);
    claim(f, "A2", 25);
    settlePilotClaim(f, "A1", { status: "UNKNOWN" });
    settlePilotClaim(f, "A2", { status: "SETTLED", actualUsd: 3 });
    expect(committedUsd(readPilotBalance(f))).toBe(28);
    expect(() => claim(f, "A3", 23)).toThrow("factory_pilot_budget_exhausted");
    expect(claim(f, "A4", 22).remainingUsd).toBe(0);
  });
  it("a settled claim cannot be settled again or released", () => {
    const f = fresh();
    claim(f, "A1", 5);
    settlePilotClaim(f, "A1", { status: "SETTLED", actualUsd: 1 });
    expect(() => settlePilotClaim(f, "A1", { status: "SETTLED", actualUsd: 0 })).toThrow("factory_pilot_claim_already_settled");
  });
});

describe("cross-process contention (two real processes, as two checkouts would be)", () => {
  it("two processes racing for $0.60 each against the $1 practice approval: exactly one wins", async () => {
    const f = fresh(), worker = path.join(mkdtempSync(path.join(tmpdir(), "t1-pilot-p-")), "claim.ts");
    writeFileSync(worker, `import { claimPilotBudget } from ${JSON.stringify(path.resolve("lib/content-factory/v2/pilotBalance.ts").replace(/\\/g, "/"))};
try { claimPilotBudget(process.argv[2], { allocationId: process.argv[3], approvalId: "OWNER-PRACTICE-20261225", orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1", sourceCommit: "${SHA}", maxUsd: 0.6, scope: "LESSON_PRACTICE" }); console.log("WON"); }
catch (e) { console.log("LOST:" + (e as Error).message); }`);
    const tsx = path.join(path.dirname(createRequire(path.resolve("package.json")).resolve("tsx/package.json")), "dist", "cli.mjs");
    const run = (id: string) => new Promise<string>((resolve) => { let out = ""; const child = spawn(process.execPath, [tsx, worker, f, id]); child.stdout.on("data", (d) => (out += d)); child.on("close", () => resolve(out.trim())); });
    expect((await Promise.all([run("P1"), run("P2")])).sort()).toEqual(["LOST:factory_pilot_approval_exhausted", "WON"]);
    expect(committedUsd(readPilotBalance(f))).toBeCloseTo(0.6);
  }, 60_000);
  it("two processes racing for $30 each against $50: exactly one wins", async () => {
    const f = fresh();
    const worker = path.join(mkdtempSync(path.join(tmpdir(), "t1-pilot-w-")), "claim.ts");
    writeFileSync(worker, `import { claimPilotBudget } from ${JSON.stringify(path.resolve("lib/content-factory/v2/pilotBalance.ts").replace(/\\/g, "/"))};
try { claimPilotBudget(process.argv[2], { allocationId: process.argv[3], approvalId: "OWNER-PILOT", orderId: "GO-X", sourceCommit: "${SHA}", maxUsd: 30, scope: "FULL_PACKAGE" }, ${JSON.stringify(PILOT)}); console.log("WON"); }
catch (e) { console.log("LOST:" + (e as Error).message); }`);
    const tsx = path.join(path.dirname(createRequire(path.resolve("package.json")).resolve("tsx/package.json")), "dist", "cli.mjs");
    const run = (id: string) => new Promise<string>((resolve) => {
      const p = spawn(process.execPath, [tsx, "--tsconfig", path.resolve("tsconfig.json"), worker, f, id], { cwd: process.cwd() });
      let out = ""; p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
      p.on("close", () => resolve(out.trim()));
    });
    const results = await Promise.all([run("RACE-1"), run("RACE-2")]);
    expect(results.filter((r) => r.endsWith("WON"))).toHaveLength(1);
    expect(results.filter((r) => r.includes("factory_pilot_budget_exhausted"))).toHaveLength(1);
    expect(committedUsd(readPilotBalance(f))).toBe(30);
  }, 60_000);
});

describe("live entry wiring (authorizeLiveRun)", () => {
  it("claims the pilot balance before reading keys, and settles at $0 when key loading fails", async () => {
    const { authorizeLiveRun, parseLiveArguments } = await import("@/scripts/content-factory-v4/liveRunCli");
    const src = (await import("node:fs")).readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8");
    const fn = src.slice(src.indexOf("export async function authorizeLiveRun"));
    expect(fn.indexOf("claimPilotBudget(")).toBeGreaterThan(-1);
    expect(fn.indexOf("claimPilotBudget(")).toBeLessThan(fn.indexOf("loadProviderKeys)("));
    expect(fn).toMatch(/settlePilotClaim\(injected\.pilotBalanceFile, allocation\.id, \{ status: "SETTLED", actualUsd: 0 \}\)/);
    expect(src).toContain("const pilotBalanceFile = canonicalPilotBalancePath();");
    expect(typeof authorizeLiveRun).toBe("function");
    expect(typeof parseLiveArguments).toBe("function");
  });
});

/** Hermetic git (CoS sandbox 35186c6c): a throwaway repository under os.tmpdir(), never the checkout's own history or layout. */
function tempRepo(commits: number) {
  const { execFileSync: git } = require("node:child_process") as typeof import("node:child_process");
  const { mkdtempSync: mk, writeFileSync: write } = require("node:fs") as typeof import("node:fs");
  const dir = mk(require("node:path").join(require("node:os").tmpdir(), "t1-git-"));
  const run = (...args: string[]) => git("git", ["-C", dir, "-c", "user.name=t1-test", "-c", "user.email=t1-test@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
  run("init", "-q");
  const shas: string[] = [];
  for (let i = 0; i < commits; i += 1) { write(require("node:path").join(dir, `f${i}.txt`), `${i}\n`); run("add", "-A"); run("commit", "-q", "-m", `c${i}`); shas.push(run("rev-parse", "HEAD")); }
  return { dir, shas, run };
}
