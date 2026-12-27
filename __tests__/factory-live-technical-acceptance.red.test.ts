/**
 * Atlas factory REVISE #1 (b9eb6850): exact Atlas TECHNICAL acceptance before any key load or spend. Atlas's control: a
 * gate-valid stub plan with a PENDING_ATLAS technical entry reached the key loader. This reproduces that exact control
 * (resolver + plan stubbed so only the technical gate stands between the call and the keys) and the refusals for
 * missing, stale (unreviewed code since), wrong-SHA and unbound verdict evidence. No key, no provider, no spend.
 */
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SHA = "a".repeat(40);
const REVIEWED = "b".repeat(40);
const state: { technical: unknown } = { technical: "PENDING_ATLAS" };

vi.mock("@/lib/content-factory/v2/reviewedOrders", async (orig) => ({
  ...(await orig<object>()),
  resolveReviewedOrder: () => ({ blueprint: {}, context: {}, materials: {}, entry: { orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T", review: { academic: { status: "ACCEPTED" }, technical: state.technical } } }),
}));
vi.mock("@/lib/content-factory/v2/packageContract", async (orig) => ({
  ...(await orig<object>()),
  validatePackagePlan: () => ({ valid: true, problems: [], components: {}, deliveryPending: [] }),
  isPlanLiveEligible: () => true,
}));

const { authorizeLiveRun, parseLiveArguments, LIVE_ALLOCATIONS_SCHEMA_VERSION } = await import("@/scripts/content-factory-v4/liveRunCli");

const day = "2026-12-03";
const args = ["--live", "--order", "GO-G04-MATH-FRACTIONS-OBJ4-T", "--allocation", "ALLOC-1", "--budget-usd", "5",
  "--providers", "author=openai,evaluate=anthropic,critique=anthropic", "--env-file", ".env.factory.local", "--out", "artifacts/factory-live/run-1"];
const allocations = { schemaVersion: LIVE_ALLOCATIONS_SCHEMA_VERSION, approvalId: "OWNER-LIVE-TEST", capUsd: 50, validFrom: day, validTo: day,
  allocations: [{ id: "ALLOC-1", orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T", sourceCommit: SHA, usd: 10, status: "AVAILABLE" }] };

const VERDICT = "artifacts/v4-coordination/ATLAS-FACTORY-TECHNICAL-PASS.md";
let root = "";
const writeVerdict = (body: string) => {
  mkdirSync(path.join(root, path.dirname(VERDICT)), { recursive: true });
  writeFileSync(path.join(root, VERDICT), body);
  return createHash("sha256").update(body).digest("hex");
};
const pass = (sha256: string, reviewedSourceCommit = REVIEWED) => ({ status: "ATLAS_PASS", reviewedSourceCommit, verdict: { path: VERDICT, sha256 } });
const run = (changedPathsSince: (base: string) => string[]) => {
  const loadKeys = vi.fn(() => ({}));
  const call = authorizeLiveRun(parseLiveArguments(args), { repositoryCommit: SHA, allocations, today: day, loadKeys, pinnedFilesRoot: root, changedPathsSince });
  return { loadKeys, call };
};
const onlyRegistry = () => ["curriculum/factory-orders/reviewed-orders.json", "curriculum/factory-orders/live-allocations.json", VERDICT];

beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), "t1-atlas-pass-")); });

describe("technical acceptance gate (before keys)", () => {
  it("Atlas's control: a gate-valid plan with PENDING_ATLAS never reaches the key loader", async () => {
    state.technical = "PENDING_ATLAS";
    const { loadKeys, call } = run(onlyRegistry);
    await expect(call).rejects.toThrow("factory_live_technical_acceptance_missing");
    expect(loadKeys).not.toHaveBeenCalled();
  });
  it("a bare ATLAS_PASS string (no bound evidence) is refused", async () => {
    state.technical = "ATLAS_PASS";
    const { loadKeys, call } = run(onlyRegistry);
    await expect(call).rejects.toThrow("factory_live_technical_acceptance_missing");
    expect(loadKeys).not.toHaveBeenCalled();
  });
  it("stale: code changed since the reviewed commit -> refused", async () => {
    state.technical = pass(writeVerdict(`Atlas PASS for ${REVIEWED}\n`));
    const { loadKeys, call } = run(() => [...onlyRegistry(), "lib/content-factory/v2/modelFactory.ts"]);
    await expect(call).rejects.toThrow("factory_live_technical_acceptance_stale:lib/content-factory/v2/modelFactory.ts");
    expect(loadKeys).not.toHaveBeenCalled();
  });
  it("wrong SHA: the reviewed commit is not an ancestor of the running commit -> refused", async () => {
    state.technical = pass(writeVerdict(`Atlas PASS for ${REVIEWED}\n`));
    const { loadKeys, call } = run(() => { throw new Error("factory_live_technical_acceptance_not_ancestor"); });
    await expect(call).rejects.toThrow("factory_live_technical_acceptance_not_ancestor");
    expect(loadKeys).not.toHaveBeenCalled();
  });
  it("verdict bytes that do not match the pinned hash -> refused", async () => {
    writeVerdict(`Atlas PASS for ${REVIEWED}\n`);
    state.technical = pass("0".repeat(64));
    const { loadKeys, call } = run(onlyRegistry);
    await expect(call).rejects.toThrow("factory_live_technical_acceptance_verdict_mismatch");
    expect(loadKeys).not.toHaveBeenCalled();
  });
  it("a verdict that does not name the reviewed commit -> refused", async () => {
    state.technical = pass(writeVerdict("Atlas PASS for some other commit\n"));
    const { loadKeys, call } = run(onlyRegistry);
    await expect(call).rejects.toThrow("factory_live_technical_acceptance_verdict_unbound");
    expect(loadKeys).not.toHaveBeenCalled();
  });
  it("a missing verdict file -> refused", async () => {
    state.technical = pass("1".repeat(64));
    const { loadKeys, call } = run(onlyRegistry);
    await expect(call).rejects.toThrow("factory_live_technical_acceptance_verdict_missing");
    expect(loadKeys).not.toHaveBeenCalled();
  });
  it("exact bound PASS with only registry/allocation/verdict changes since -> the gate opens (keys are then loaded)", async () => {
    state.technical = pass(writeVerdict(`Atlas PASS for ${REVIEWED}\n`));
    const { loadKeys, call } = run(onlyRegistry);
    await expect(call).resolves.toBeTruthy();
    expect(loadKeys).toHaveBeenCalledTimes(1);
  });
  it("the reviewed commit itself (nothing changed since) also opens the gate", async () => {
    state.technical = pass(writeVerdict(`Atlas PASS for ${SHA}\n`), SHA);
    const { loadKeys, call } = run(() => []);
    await expect(call).resolves.toBeTruthy();
    expect(loadKeys).toHaveBeenCalledTimes(1);
  });
});

describe("git default (hermetic repository)", () => {
  it("lists real changed paths from an ancestor, nothing from HEAD itself, and refuses a non-ancestor commit", async () => {
    const { gitChangedPathsSince } = await import("@/lib/content-factory/v2/technicalAcceptance");
    const repo = tempRepo(2);
    expect(gitChangedPathsSince(repo.shas[0], repo.dir)).toEqual(["f1.txt"]);
    expect(gitChangedPathsSince(repo.shas[1], repo.dir)).toEqual([]);
    expect(() => gitChangedPathsSince("f".repeat(40), repo.dir)).toThrow("factory_live_technical_acceptance_not_ancestor");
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
