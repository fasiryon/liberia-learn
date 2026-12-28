/**
 * Owner-approved pilot budget C3 (2026-11-18): G4 $5, G9 $5, OpenAI $3, $37 held, inside the $50 aggregate cap.
 * Mocked providers only: no network, no keys, no spend. Verifies the EXISTING spending stop (spendStop.ts, T2 a28fa74a):
 * the exact C3 allocations are accepted, every allocation refuses the call that would cross its own cap BEFORE dispatch
 * (the provider mock is never invoked for it), allocations cannot borrow from each other, and the cap cannot be raised.
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createSpendStoppedCompletion, initializeSpendLedger, readSpendLedger } from "@/lib/content-factory/v2/spendStop";

const pin = { sourceCommit: "c".repeat(40), requestHash: "d".repeat(64) };
const C3 = [
  { requestId: "pilot-g4-math", orderId: "GO-G04-P1-MATH-U1", maxUsd: 5, ...pin },
  { requestId: "pilot-g9-science", orderId: "GO-G09-SCIENCE-U1-T", maxUsd: 5, ...pin },
  { requestId: "pilot-openai-secondary", orderId: "GO-G04-P1-MATH-U1", maxUsd: 3, ...pin },
];
const MODEL = { anthropic: PINNED_MODELS.anthropic.model, openai: PINNED_MODELS.openai.model } as const;

const faults = vi.hoisted(() => ({ rename: 0, lock: 0, lockCode: "EEXIST" }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    renameSync(...args: Parameters<typeof fs.renameSync>) {
      if (faults.rename > 0) {
        faults.rename--;
        throw Object.assign(new Error("sharing violation"), { code: "EPERM" });
      }
      return fs.renameSync(...args);
    },
    mkdirSync(...args: Parameters<typeof fs.mkdirSync>) {
      if (String(args[0]).endsWith(".lock") && faults.lock > 0) {
        faults.lock--;
        throw Object.assign(new Error("lock held"), { code: faults.lockCode });
      }
      return fs.mkdirSync(...args);
    },
  };
});

let directory: string, ledgerPath: string;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-18T15:00:00Z"));
  directory = mkdtempSync(resolve(process.cwd(), ".spend-stop-test-")); ledgerPath = join(directory, "ledger.json");
});
afterEach(() => {
  faults.rename = faults.lock = 0; faults.lockCode = "EEXIST";
  vi.useRealTimers();
  if (!resolve(directory).startsWith(resolve(process.cwd(), ".spend-stop-test-"))) throw Error("unsafe test cleanup");
  rmSync(directory, { recursive: true, force: true });
});
const initialize = (allocations = C3) =>
  initializeSpendLedger(ledgerPath, { approvalId: "C3-PILOT-2026-11-18-TEST", capUsd: 50, validOn: "2026-11-18", timeZone: "America/New_York", allocations });

/** A mocked provider that reports the largest usage the reservation allows (worst case), never a network call. */
function mockProvider(provider: keyof typeof MODEL, inputTokens: number) {
  return vi.fn(async () => ({ content: "synthetic", model: MODEL[provider], tier: "smart" as const, inputTokens, outputTokens: 8000, estimatedCostUSD: 0, latencyMs: 1 }));
}
function guard(requestId: string, complete: ReturnType<typeof mockProvider>) {
  const allocation = C3.find((a) => a.requestId === requestId)!;
  return createSpendStoppedCompletion({ ledgerPath, requestId, orderId: allocation.orderId, sourceCommit: pin.sourceCommit, requestHash: pin.requestHash, complete, timeoutMs: 1000 });
}
/** Drive calls until the stop refuses; returns how many reached the provider and the refusal. */
async function spendUntilRefused(requestId: string, provider: keyof typeof MODEL, promptChars: number) {
  const complete = mockProvider(provider, promptChars);
  const run = guard(requestId, complete);
  const request = { provider, maxTokens: 8000, messages: [{ role: "user" as const, content: "x".repeat(promptChars) }] };
  for (let i = 0; i < 40; i += 1) {
    try { await run.complete(request); } catch (error) { return { dispatched: complete.mock.calls.length, error: (error as Error).message }; }
  }
  return { dispatched: complete.mock.calls.length, error: "never_refused" };
}
const usedMicros = (requestId: string) => Object.values(readSpendLedger(ledgerPath).calls)
  .filter((c) => c.requestId === requestId).reduce((n, c) => n + (c.actualMicros ?? c.reservedMicros), 0);

describe("C3 pilot budget on the existing spending stop (mocked, no spend)", () => {
  const request = { provider: "openai" as const, maxTokens: 8000, messages: [{ role: "user" as const, content: "example" }] };
  it.each([2, 20, Infinity])("handles %s settlement sharing violations without redispatch", async (count) => {
    initialize();
    const provider = mockProvider("openai", 1);
    const result = await provider();
    provider.mockClear();
    provider.mockImplementationOnce(async () => {
      faults.rename = count;
      return result;
    });
    const run = guard("pilot-openai-secondary", provider);
    if (count === 2) {
      await run.complete(request);
      run.finish();
      expect(Object.values(readSpendLedger(ledgerPath).calls)[0].status).toBe("SETTLED");
    } else {
      await expect(run.complete(request)).rejects.toThrow("factory_spend_ledger_io");
      await expect(run.complete(request)).rejects.toThrow("factory_spend_stopped");
      expect(() => run.finish()).toThrow("unfinished_or_unknown");
      const ledger = readSpendLedger(ledgerPath);
      expect(ledger.state).toBe(count === 20 ? "POISONED" : "ACTIVE");
      expect(Object.values(ledger.calls)[0].status).toBe(count === 20 ? "UNKNOWN" : "RESERVED");
      if (count === 20) expect(Object.values(ledger.calls)[0].failureCode).toBe("factory_spend_ledger_io");
    }
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it("retries lock contention and stops on persistent pre-dispatch rename failure", async () => {
    initialize();
    const provider = mockProvider("openai", 1);
    faults.lock = 2;
    const run = guard("pilot-openai-secondary", provider);
    faults.rename = Infinity;
    await expect(run.complete(request)).rejects.toThrow("factory_spend_ledger_io");
    await expect(run.complete(request)).rejects.toThrow("factory_spend_stopped");
    expect(provider).toHaveBeenCalledTimes(0);
  });
  it.each(["EPERM", "EACCES", "EBUSY"])("a lock Windows is still removing (%s) is waited for, and one that never opens stops before any call", async (code) => {
    initialize(); faults.lockCode = code;
    const provider = mockProvider("openai", 1), run = guard("pilot-openai-secondary", provider);
    faults.lock = 2; await run.complete(request);
    expect(provider).toHaveBeenCalledTimes(1); expect(Object.values(readSpendLedger(ledgerPath).calls).map((call) => call.status)).toEqual(["SETTLED"]);
    faults.lock = Infinity; await expect(run.complete(request)).rejects.toThrow("factory_spend_ledger_busy");
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it("accepts exactly G4 $5 + G9 $5 + OpenAI $3 under the $50 cap, leaving $37 unallocated", () => {
    initialize();
    const ledger = readSpendLedger(ledgerPath);
    expect(ledger.capMicros).toBe(50_000_000);
    expect(Object.fromEntries(Object.entries(ledger.allocations).map(([k, a]) => [k, a.maxMicros])))
      .toEqual({ "pilot-g4-math": 5_000_000, "pilot-g9-science": 5_000_000, "pilot-openai-secondary": 3_000_000 });
    expect(50_000_000 - Object.values(ledger.allocations).reduce((n, a) => n + a.maxMicros, 0)).toBe(37_000_000);
  });

  it("refuses an allocation set above the $50 cap, and any re-initialization that would raise or reset it", () => {
    expect(() => initialize([...C3, { requestId: "extra", orderId: "GO-G04-P1-MATH-U1", maxUsd: 38, ...pin }])).toThrow(/cap/);
    initialize();
    expect(() => initialize()).toThrow();
    expect(readSpendLedger(ledgerPath).capMicros).toBe(50_000_000);
  });

  it("G4 $5: the call that would cross $5 is refused before dispatch; spend never exceeds $5", async () => {
    initialize();
    const out = await spendUntilRefused("pilot-g4-math", "anthropic", 300_000); // 300,000 x $2/M + 8,000 x $10/M = $0.68 per call: seven fit in $5
    expect(out.error).toMatch(/budget_exceeded_before_dispatch/);
    expect(out.dispatched).toBe(7);
    expect(usedMicros("pilot-g4-math")).toBeLessThanOrEqual(5_000_000);
    expect(readSpendLedger(ledgerPath).allocations["pilot-g4-math"].status).toBe("STOPPED");
  });

  it("G9 $5 is independent: G4's exhaustion neither blocks nor lends to G9", async () => {
    initialize();
    await spendUntilRefused("pilot-g4-math", "anthropic", 300_000);
    const out = await spendUntilRefused("pilot-g9-science", "anthropic", 300_000);
    expect(out.dispatched).toBe(7);
    expect(out.error).toMatch(/budget_exceeded_before_dispatch/);
    expect(usedMicros("pilot-g9-science")).toBeLessThanOrEqual(5_000_000);
  });

  it("OpenAI $3: refused before dispatch at the $3 line", async () => {
    initialize();
    const out = await spendUntilRefused("pilot-openai-secondary", "openai", 2_000_000); // 2,000,000 x $0.10/M + 8,000 x $0.50/M = $0.204 per call: fourteen fit in $3
    expect(out.error).toMatch(/budget_exceeded_before_dispatch/);
    expect(out.dispatched).toBe(14);
    expect(usedMicros("pilot-openai-secondary")).toBeLessThanOrEqual(3_000_000);
  });

  it("the 30-call ceiling is a second, independent stop: small calls never reach $5", async () => {
    initialize();
    const out = await spendUntilRefused("pilot-g4-math", "anthropic", 10);
    expect(out.dispatched).toBe(30);
    expect(out.error).toMatch(/budget_exceeded_before_dispatch/);
    expect(usedMicros("pilot-g4-math")).toBeLessThan(5_000_000);
  });

  it("no network is used anywhere in this verification", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network prohibited"));
    try { initialize(); await spendUntilRefused("pilot-g9-science", "anthropic", 300_000); expect(network).not.toHaveBeenCalled(); }
    finally { network.mockRestore(); }
  });
});
