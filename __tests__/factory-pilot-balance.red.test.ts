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
const claim = (f: string, id: string, usd: number) => claimPilotBudget(f, { allocationId: id, approvalId: "OWNER-PILOT", orderId: "GO-X", sourceCommit: SHA, maxUsd: usd });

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
  it("two processes racing for $30 each against $50: exactly one wins", async () => {
    const f = fresh();
    const worker = path.join(mkdtempSync(path.join(tmpdir(), "t1-pilot-w-")), "claim.ts");
    writeFileSync(worker, `import { claimPilotBudget } from ${JSON.stringify(path.resolve("lib/content-factory/v2/pilotBalance.ts").replace(/\\/g, "/"))};
try { claimPilotBudget(process.argv[2], { allocationId: process.argv[3], approvalId: "OWNER-PILOT", orderId: "GO-X", sourceCommit: "${SHA}", maxUsd: 30 }); console.log("WON"); }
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
