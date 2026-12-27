/**
 * Spend ledger 2.0.0 (R2): T2 + Atlas limits rulings and the owner direction of 2026-12-22. An unresolved payment
 * quarantines its own order at full charge; an accounting integrity failure halts everything. Mock transport only, $0.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquireSpendOwnership, createSpendStoppedCompletion, initializeSpendLedger, readSpendLedger, reconcileSpendCall, releaseSpendOwnership } from "@/lib/content-factory/v2/spendStop";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";

const pins = { sourceCommit: "a".repeat(40), requestHash: "b".repeat(64) };
const evidenceHash = "e".repeat(64);
const reply = { content: "synthetic", model: PINNED_MODELS.openai.model, tier: "smart" as const, inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0 };
const ask = { provider: "openai" as const, maxTokens: 20, messages: [{ role: "user" as const, content: "synthetic" }] };
let dir: string, ledgerPath: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "factory-ledger-v2-")); ledgerPath = join(dir, "ledger.json"); });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const init = (policy: { callTimeoutMs?: number } | undefined = {}, maxCalls?: number, maxUsd = 1) => initializeSpendLedger(ledgerPath, { approvalId: "synthetic", capUsd: 2, timeZone: "America/New_York", validOn: today(), policy,
  allocations: ["a", "b"].map(requestId => ({ requestId, orderId: requestId, ...pins, maxUsd, ...(maxCalls === undefined ? {} : { maxCalls }) })) });
type Complete = Parameters<typeof createSpendStoppedCompletion>[0]["complete"];
const open = (requestId: string, ownerToken: string | undefined, complete: Complete = async () => reply) => createSpendStoppedCompletion({ ledgerPath, requestId, orderId: requestId, ...pins, ownerToken, complete });
const charge = () => Object.values(readSpendLedger(ledgerPath).calls).reduce((n, c) => n + (c.actualMicros ?? c.reservedMicros), 0);

describe("limits are fixed in the ledger before any claim", () => {
  it.each([[undefined, 30], [39, 39], [5, 5]])("maxCalls %s dispatches exactly %i calls and refuses the next before payment", async (maxCalls, limit) => {
    init({}, maxCalls);
    const complete = vi.fn(async () => reply), run = open("a", acquireSpendOwnership(ledgerPath).token, complete);
    for (let i = 0; i < limit; i++) await run.complete(ask);
    await expect(run.complete(ask)).rejects.toThrow("factory_spend_budget_exceeded_before_dispatch");
    expect(complete).toHaveBeenCalledTimes(limit);
  });
  it("refuses 40 calls, a deadline above 90 s, and limits on a ledger without a policy", () => {
    expect(() => init({}, 40)).toThrow("factory_spend_ledger_invalid");
    expect(() => init({ callTimeoutMs: 90_001 })).toThrow("factory_spend_ledger_invalid");
    expect(() => initializeSpendLedger(ledgerPath, { approvalId: "synthetic", capUsd: 2, timeZone: "America/New_York", validOn: today(), allocations: [{ requestId: "a", orderId: "a", ...pins, maxUsd: 1, maxCalls: 39 }] })).toThrow("factory_spend_policy_required");
  });
  it("a ledger without a policy stays 1.0.0 with 30 calls", async () => {
    initializeSpendLedger(ledgerPath, { approvalId: "synthetic", capUsd: 2, timeZone: "America/New_York", validOn: today(), allocations: [{ requestId: "a", orderId: "a", ...pins, maxUsd: 1 }] });
    expect(readSpendLedger(ledgerPath).schemaVersion).toBe("factory-spend-ledger/1.0.0");
    const run = open("a", undefined);
    for (let i = 0; i < 30; i++) await run.complete(ask);
    await expect(run.complete(ask)).rejects.toThrow("budget_exceeded_before_dispatch");
  });
  it.each([[undefined, 30_000], [90_000, 90_000]])("deadline %s: waits %i ms, and tells the transport to abort earlier", async (callTimeoutMs, deadline) => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
    init({ callTimeoutMs });
    const seen: number[] = [], run = open("a", acquireSpendOwnership(ledgerPath).token, (_options, network, call) => { expect(network).toBeUndefined(); seen.push(call.timeoutMs); return new Promise(() => undefined); });
    const waiting = run.complete(ask); const settled = vi.fn(); waiting.catch(settled);
    await vi.advanceTimersByTimeAsync(deadline - 1); expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); await expect(waiting).rejects.toThrow("factory_spend_timeout");
    expect(seen[0]).toBeLessThan(deadline); expect(seen[0]).toBeGreaterThan(deadline - 5_000);
  });
  it("refuses a call whose deadline would pass the authorized day", async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
    init({ callTimeoutMs: 90_000 });
    const complete = vi.fn(async () => reply), run = open("a", acquireSpendOwnership(ledgerPath).token, complete);
    vi.setSystemTime(new Date("2026-12-23T04:59:00Z")); // 23:59 in New York: 60 s left, 90 s needed
    await expect(run.complete(ask)).rejects.toThrow("authorization_expired");
    expect(complete).not.toHaveBeenCalled();
  });
});

describe("unresolved payment: that order only, at full charge", () => {
  it.each([["provider_failed", async () => { throw new Error("SECRET socket text"); }], ["usage_unknown", async () => ({ ...reply, inputTokens: undefined as never })]])("%s quarantines a and leaves b running", async (failureCode, broken) => {
    init(); const { token } = acquireSpendOwnership(ledgerPath);
    const a = open("a", token, broken as Complete), b = open("b", token);
    await expect(a.complete(ask)).rejects.toThrow(`factory_spend_${failureCode}`);
    const ledger = readSpendLedger(ledgerPath), call = ledger.calls["a:1"];
    expect([ledger.state, ledger.allocations.a.status, call.status, call.failureCode, call.actualMicros]).toEqual(["ACTIVE", "QUARANTINED", "UNKNOWN", failureCode, null]);
    expect(charge()).toBe(call.reservedMicros);
    expect(readFileSync(ledgerPath, "utf8")).not.toContain("SECRET");
    await b.complete(ask); b.finish();
    await expect(a.complete(ask)).rejects.toThrow("factory_spend_stopped");
    expect(() => a.finish()).toThrow(); expect(() => open("a", token)).toThrow("already_claimed");
  });
  it("a late success after the deadline stays unknown", async () => {
    init({ callTimeoutMs: 20 }); const { token } = acquireSpendOwnership(ledgerPath);
    const run = open("a", token, () => new Promise(resolve => setTimeout(() => resolve(reply), 60)));
    await expect(run.complete(ask)).rejects.toThrow("timeout");
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(readSpendLedger(ledgerPath).calls["a:1"]).toMatchObject({ status: "UNKNOWN", actualMicros: null });
  });
  it("another call of the same order still records its known cost", async () => {
    init(); const { token } = acquireSpendOwnership(ledgerPath);
    let release = () => {}, n = 0;
    const run = open("a", token, async () => { if (++n === 2) throw new Error("lost"); await new Promise<void>(resolve => { release = resolve; }); return reply; });
    const first = run.complete(ask);
    await expect(run.complete(ask)).rejects.toThrow("provider_failed");
    release(); await first;
    expect(Object.values(readSpendLedger(ledgerPath).calls).map(c => c.status)).toEqual(["SETTLED", "UNKNOWN"]);
  });
});

describe("accounting integrity failure: all paid work stops", () => {
  it.each([["usage_exceeds_reservation", { ...reply, outputTokens: 9_999 }], ["model_mismatch", { ...reply, model: "another-model" }]])("%s poisons the ledger", async (code, bad) => {
    init(); const { token } = acquireSpendOwnership(ledgerPath);
    const a = open("a", token, async () => bad), sent = vi.fn(async () => reply), b = open("b", token, sent);
    await expect(a.complete(ask)).rejects.toThrow(`factory_spend_${code}`);
    expect(readSpendLedger(ledgerPath).state).toBe("POISONED");
    await expect(b.complete(ask)).rejects.toThrow("factory_spend_stopped"); expect(sent).not.toHaveBeenCalled();
    expect(() => acquireSpendOwnership(ledgerPath)).toThrow();
  });
  it("refuses an edited ledger", () => {
    init(); writeFileSync(ledgerPath, readFileSync(ledgerPath, "utf8").replace('"maxCalls":30', '"maxCalls":39'));
    expect(() => acquireSpendOwnership(ledgerPath)).toThrow("factory_spend_ledger_integrity");
  });
});

/** Changes a stored ledger and seals it again, as another version of this program could have written it. */
function rewrite(change: (ledger: any) => void) {
  const { hash: _hash, ...ledger } = JSON.parse(readFileSync(ledgerPath, "utf8")); change(ledger);
  writeFileSync(ledgerPath, JSON.stringify({ ...ledger, hash: createHash("sha256").update(canonicalizeJson(ledger)).digest("hex") }));
}
describe("a ledger that is intact but not safe to use here", () => {
  it("opened on another computer: never taken over, even when that process number is not running here", () => {
    const gone = spawnSync(process.execPath, ["-e", ""]).pid; init(); acquireSpendOwnership(ledgerPath);
    rewrite(ledger => { ledger.owner = { ...ledger.owner, pid: gone, host: "another-computer" }; });
    expect(() => acquireSpendOwnership(ledgerPath)).toThrow("factory_spend_ledger_owned");
    rewrite(ledger => { ledger.owner.host = hostname(); }); expect(acquireSpendOwnership(ledgerPath).quarantined).toEqual([]);
  });
  it("approved at other prices: refused", () => {
    init(); rewrite(ledger => { ledger.pricesHash = "d".repeat(64); });
    expect(() => acquireSpendOwnership(ledgerPath)).toThrow("factory_spend_price_table_changed");
  });
  it("more input than the reservation allowed stops all paid work, even when the total cost is lower", async () => {
    init(); const { token } = acquireSpendOwnership(ledgerPath), a = open("a", token, async () => ({ ...reply, inputTokens: 1060, outputTokens: 0 }));
    await expect(a.complete(ask)).rejects.toThrow("factory_spend_usage_exceeds_reservation");
    expect(1060 * PINNED_MODELS.openai.input).toBeLessThan(Object.values(readSpendLedger(ledgerPath).calls)[0].reservedMicros);
    expect(readSpendLedger(ledgerPath).state).toBe("POISONED");
  });
});

describe("one owner", () => {
  it("refuses a second owner, a claim or call without the token, and release by a stranger", async () => {
    init(); const { token } = acquireSpendOwnership(ledgerPath);
    expect(() => acquireSpendOwnership(ledgerPath)).toThrow("factory_spend_ledger_owned");
    for (const wrong of [undefined, "00000000-0000-4000-8000-000000000000"]) expect(() => open("a", wrong)).toThrow("factory_spend_not_owner");
    expect(() => releaseSpendOwnership(ledgerPath, "00000000-0000-4000-8000-000000000000")).toThrow("not_owner");
    const sent = vi.fn(async () => reply), a = open("a", token, sent);
    releaseSpendOwnership(ledgerPath, token); acquireSpendOwnership(ledgerPath);
    await expect(a.complete(ask)).rejects.toThrow("factory_spend_not_owner"); expect(sent).not.toHaveBeenCalled();
  });
  it("a held file lock refuses ownership and changes nothing", () => {
    init(); const before = readFileSync(ledgerPath, "utf8"); mkdirSync(`${ledgerPath}.lock`);
    expect(() => acquireSpendOwnership(ledgerPath)).toThrow("factory_spend_ledger_busy");
    rmdirSync(`${ledgerPath}.lock`); expect(readFileSync(ledgerPath, "utf8")).toBe(before);
  });
  it("a process killed mid-call: its order is quarantined at full charge, the other stays available", () => {
    init();
    const child = spawnSync(process.execPath, ["--require", "tsx/cjs", "-e", `
      const s = require("./lib/content-factory/v2/spendStop.ts");
      const [ledgerPath, sourceCommit, requestHash] = process.argv.slice(1);
      const { token } = s.acquireSpendOwnership(ledgerPath);
      s.createSpendStoppedCompletion({ ledgerPath, requestId: "a", orderId: "a", sourceCommit, requestHash, ownerToken: token,
        complete: async () => process.exit(9) }).complete({ provider: "openai", maxTokens: 20, messages: [{ role: "user", content: "x" }] });
    `, ledgerPath, pins.sourceCommit, pins.requestHash], { encoding: "utf8" });
    expect([child.status, child.stderr]).toEqual([9, ""]);
    const reserved = readSpendLedger(ledgerPath).calls["a:1"]; expect(reserved.status).toBe("RESERVED");
    const { token, quarantined } = acquireSpendOwnership(ledgerPath);
    expect(quarantined).toEqual(["a"]);
    const ledger = readSpendLedger(ledgerPath);
    expect(ledger.calls["a:1"]).toMatchObject({ status: "UNKNOWN", failureCode: "orphaned_by_restart", reservedMicros: reserved.reservedMicros });
    expect([ledger.allocations.a.status, ledger.allocations.b.status]).toEqual(["QUARANTINED", "AVAILABLE"]);
    expect(() => open("a", token)).toThrow("already_claimed"); expect(() => open("b", token)).not.toThrow();
  }, 30_000);
});

describe("manual reconciliation", () => {
  const unknownCall = async () => { init(); const { token } = acquireSpendOwnership(ledgerPath);
    await expect(open("a", token, async () => { throw new Error("lost"); }).complete(ask)).rejects.toThrow(); return token; };
  it("records the billed amount with its evidence and never makes the order runnable again", async () => {
    const token = await unknownCall();
    reconcileSpendCall(ledgerPath, { callId: "a:1", actualMicros: 7, evidenceHash, reconciledBy: "operator" });
    const ledger = readSpendLedger(ledgerPath);
    expect(ledger.calls["a:1"]).toMatchObject({ status: "SETTLED", actualMicros: 7, reconciliation: { evidenceHash, reconciledBy: "operator" } });
    expect(ledger.allocations.a.status).toBe("STOPPED"); expect(charge()).toBe(7);
    expect(() => open("a", token)).toThrow("already_claimed");
  });
  it("refuses a bill above the reservation, a settled call, an unknown call id and a missing evidence hash", async () => {
    await unknownCall(); const good = { callId: "a:1", actualMicros: 7, evidenceHash, reconciledBy: "operator" };
    expect(() => reconcileSpendCall(ledgerPath, { ...good, actualMicros: 49_000_000 })).toThrow("factory_spend_reconcile_exceeds_reservation");
    expect(() => reconcileSpendCall(ledgerPath, { ...good, callId: "a:2" })).toThrow("factory_spend_reconcile_not_unknown");
    expect(() => reconcileSpendCall(ledgerPath, { ...good, evidenceHash: "" })).toThrow("factory_spend_ledger_invalid");
    expect(readSpendLedger(ledgerPath).calls["a:1"].status).toBe("UNKNOWN");
    reconcileSpendCall(ledgerPath, good);
    expect(() => reconcileSpendCall(ledgerPath, good)).toThrow("not_unknown");
  });
});
