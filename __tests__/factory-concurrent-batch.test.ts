/** Concurrent batch driver over the real spend ledger. Mock transport only: no network, no key, $0. */
import { PINNED_MODELS, completePinned } from "@/lib/ai/pinnedCompletion";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runFactoryBatch, type BatchOrder } from "@/lib/content-factory/v2/concurrentBatch";
import { acquireSpendOwnership, initializeSpendLedger, readSpendLedger, reconcileSpendCall } from "@/lib/content-factory/v2/spendStop";
import type { ModelComplete } from "@/lib/content-factory/v2/modelExecutors";
import { referenceOrder } from "./fixtures/factory/reference/runReferenceWith";

let dir: string, ledgerPath: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "factory-batch-")); ledgerPath = join(dir, "ledger.json"); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const orders = (n: number): BatchOrder[] => Array.from({ length: n }, (_, i) => ({ requestId: `r${i}`, orderId: `o${i}`, sourceCommit: "a".repeat(40), requestHash: "b".repeat(64) }));
const ledgerFor = (list: BatchOrder[], maxUsd: (o: BatchOrder) => number = () => 1) => initializeSpendLedger(ledgerPath, { approvalId: "synthetic", capUsd: 50, timeZone: "America/New_York", policy: {},
  validOn: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
  allocations: list.map(o => ({ ...o, maxUsd: maxUsd(o) })) });
const reply = { content: "synthetic", model: PINNED_MODELS.openai.model, tier: "smart" as const, inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0 };
const tick = (ms = 3) => new Promise(resolve => setTimeout(resolve, ms));
const ask = (complete: ModelComplete, tag: string) => complete({ provider: "openai", maxTokens: 20, messages: [{ role: "user", content: tag }] });
/** Three calls; each message names its order, so the transport can see who is calling. */
const threeCalls = async (order: BatchOrder, complete: ModelComplete) => { for (let i = 0; i < 3; i++) await ask(complete, `${order.requestId}#${i}`); return order.requestId; };
const recording = (behave: (tag: string) => Promise<void> = async () => {}) => {
  const seen: string[] = [];
  return { seen, transport: async (options: { messages: readonly { content: unknown }[] }) => { const tag = String(options.messages[0].content); seen.push(tag); await tick(); await behave(tag); return reply; } };
};

describe("runFactoryBatch", () => {
  it.each([1, 4, 8, 16])("settles every order exactly once and never exceeds %i lanes", async concurrency => {
    const list = orders(20); ledgerFor(list);
    let active = 0, peak = 0;
    const { seen, transport } = recording();
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency, transport,
      runOrder: async (o, c) => { peak = Math.max(peak, ++active); try { return await threeCalls(o, c); } finally { active--; } } });
    expect(result.halted).toBeNull();
    expect(result.outcomes.map(o => [o.requestId, o.status])).toEqual(list.map(o => [o.requestId, "SETTLED"]));
    expect(peak).toBe(concurrency);
    expect(new Set(seen).size).toBe(60); expect(seen).toHaveLength(60);
    const ledger = readSpendLedger(ledgerPath);
    expect(Object.values(ledger.calls).filter(c => c.status === "SETTLED")).toHaveLength(60);
    expect(Object.values(ledger.allocations).every(a => a.status === "COMPLETED")).toBe(true);
  });

  it("isolates one failing order, and a rerun repeats neither the finished nor the failed ones", async () => {
    const list = orders(6); ledgerFor(list);
    const runOrder = async (o: BatchOrder, c: ModelComplete) => { await ask(c, `${o.requestId}#0`); if (o.requestId === "r2") throw new Error("package defect"); return o.requestId; };
    const first = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, transport: recording().transport, runOrder });
    expect(first.halted).toBeNull();
    expect(first.outcomes.map(o => o.status)).toEqual(["SETTLED", "SETTLED", "FAILED", "SETTLED", "SETTLED", "SETTLED"]);
    expect(first.outcomes[2].code).toBe("factory_batch_order_failed");
    const again = recording();
    const second = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, transport: again.transport, runOrder });
    expect(second.outcomes.map(o => o.status)).toEqual(["ALREADY_SETTLED", "ALREADY_SETTLED", "REQUIRES_RECOVERY", "ALREADY_SETTLED", "ALREADY_SETTLED", "ALREADY_SETTLED"]);
    expect(again.seen).toEqual([]);
  });

  it("an order that reaches its own cap stops alone, before dispatch", async () => {
    const list = orders(4); ledgerFor(list, o => (o.requestId === "r1" ? 0.000001 : 1));
    const { seen, transport } = recording();
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, transport, runOrder: threeCalls });
    expect(result.halted).toBeNull();
    expect(result.outcomes.map(o => o.status)).toEqual(["SETTLED", "FAILED", "SETTLED", "SETTLED"]);
    expect(seen.some(tag => tag.startsWith("r1#"))).toBe(false);
  });

  it("an unresolved payment quarantines its order at full charge; every other order settles and nothing is replayed", async () => {
    const list = orders(12); ledgerFor(list);
    const { seen, transport } = recording(async tag => { if (tag === "r1#1") throw new Error("socket closed"); });
    // The pipeline swallows call errors into a result, as the real factory does: the outcome must not depend on a throw.
    const runOrder = async (o: BatchOrder, c: ModelComplete) => { try { return await threeCalls(o, c); } catch { return "swallowed"; } };
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, transport, runOrder });
    expect(result.halted).toBeNull();
    expect(result.outcomes.map(o => o.status)).toEqual(list.map(o => (o.requestId === "r1" ? "QUARANTINED" : "SETTLED")));
    expect(result.outcomes[1].code).toBe("factory_spend_provider_failed");
    const ledger = readSpendLedger(ledgerPath);
    expect(ledger.calls["r1:2"]).toMatchObject({ status: "UNKNOWN", actualMicros: null }); expect(ledger.calls["r1:2"].reservedMicros).toBeGreaterThan(0);
    const again = recording();
    const second = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, transport: again.transport, runOrder });
    expect(second.outcomes[1]).toMatchObject({ status: "REQUIRES_RECOVERY", code: "allocation_quarantined" });
    expect(again.seen).toEqual([]); expect(new Set(seen).size).toBe(seen.length);
    reconcileSpendCall(ledgerPath, { callId: "r1:2", actualMicros: 5, evidenceHash: "e".repeat(64), reconciledBy: "operator" });
    const third = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, transport: again.transport, runOrder });
    expect(third.outcomes[1]).toMatchObject({ status: "REQUIRES_RECOVERY", code: "allocation_stopped" }); expect(again.seen).toEqual([]);
  });

  it("an accounting integrity failure halts every lane: no new call, no new order", async () => {
    const list = orders(8); ledgerFor(list);
    const seen: string[] = [];
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, runOrder: threeCalls,
      transport: async options => { const tag = String(options.messages[0].content); seen.push(tag); await tick(tag === "r0#0" ? 1 : 30); return tag === "r0#0" ? { ...reply, outputTokens: 9_999 } : reply; } });
    expect(result.halted).toBe("usage_exceeds_reservation");
    expect(seen.sort()).toEqual(["r0#0", "r1#0", "r2#0", "r3#0"]);
    expect(result.outcomes.map(o => o.status)).toEqual(["UNSETTLED", "FAILED", "FAILED", "FAILED", ...Array(4).fill("NOT_STARTED")]);
    expect(Object.values(readSpendLedger(ledgerPath).calls).filter(c => c.status === "SETTLED")).toHaveLength(3); // sent before the halt: still recorded
    await expect(runFactoryBatch({ ledgerPath, orders: list, concurrency: 4, transport: recording().transport, runOrder: threeCalls })).rejects.toThrow("factory_spend_ledger_poisoned");
  });

  /** The first call fails while another program holds the ledger's file lock, so the quarantine cannot be written. */
  const lockedFailure = () => recording(async tag => {
    if (tag !== "r0#0") return;
    mkdirSync(`${ledgerPath}.lock`); setTimeout(() => rmSync(`${ledgerPath}.lock`, { recursive: true, force: true }), 0);
    throw new Error("socket closed while the ledger is locked");
  });

  it("Atlas 12-22 regression: an unrecorded quarantine halts, and a restart without that order is refused with its reservation intact", async () => {
    const list = orders(2); ledgerFor(list);
    const { seen, transport } = lockedFailure();
    const runOrder = async (o: BatchOrder, c: ModelComplete) => { try { return await ask(c, `${o.requestId}#0`); } finally { await tick(10); } };
    const first = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 1, transport, runOrder });
    expect([first.halted, ...first.outcomes.map(o => o.status)]).toEqual(["quarantine_not_recorded", "UNSETTLED", "NOT_STARTED"]);
    const before = readSpendLedger(ledgerPath); expect([before.state, before.calls["r0:1"].status]).toEqual(["ACTIVE", "RESERVED"]);
    // T2 REVISE 60989cee: no automatic restart after a ledger failure, even one the ledger could not record. (A plain
    // crash is different: factory-spend-ledger-v2 kills a process mid-call, and only that order is quarantined.)
    await expect(runFactoryBatch({ ledgerPath, orders: list.slice(1), concurrency: 1, transport, runOrder })).rejects.toThrow("factory_spend_ledger_poisoned");
    expect(readSpendLedger(ledgerPath).calls).toEqual(before.calls);
    expect(seen).toEqual(["r0#0"]);
  });

  it("halts the other lanes as soon as the call fails, while the failing order is still running", async () => {
    const list = orders(6); ledgerFor(list);
    const { seen, transport } = lockedFailure();
    let release = () => {}; const othersDone = new Promise<void>(resolve => { release = resolve; });
    // r0 swallows its error and stays open until r1 has ended, so only an immediate halt can stop r1 and the later orders.
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 2, transport, runOrder: async (o, c) => {
      if (o.requestId === "r0") { try { await ask(c, "r0#0"); } catch { await othersDone; await tick(20); } return "swallowed"; }
      try { await tick(60); return await ask(c, `${o.requestId}#0`); } finally { release(); }
    } });
    expect(seen).toEqual(["r0#0"]);
    expect(result.halted).toBe("quarantine_not_recorded");
    expect(result.outcomes.map(o => o.status)).toEqual(["UNSETTLED", "FAILED", ...Array(4).fill("NOT_STARTED")]);
  });

  it("an order that fails with a call in flight waits for its cost, and can never call again", async () => {
    const list = orders(2); ledgerFor(list);
    const { seen, transport } = recording(async () => { await tick(40); });
    let late: ModelComplete | undefined;
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 1, transport, runOrder: async (o, c) => {
      if (o.requestId === "r1") { await expect(ask(late!, "r0#late")).rejects.toThrow("factory_batch_halted"); return "ok"; }
      late = c; void ask(c, "r0#0"); throw new Error("SECRET provider text");
    } });
    expect(result.outcomes.map(o => [o.status, o.code])).toEqual([["FAILED", "factory_batch_order_failed"], ["SETTLED", null]]);
    expect(seen).toEqual(["r0#0"]); expect(readSpendLedger(ledgerPath).calls["r0:1"].status).toBe("SETTLED");
  });

  /** T2 REVISE 60989cee: a ledger that cannot be used is an accounting failure at every step, before a payment as well as after. */
  const lock = () => mkdirSync(`${ledgerPath}.lock`), unlock = () => rmdirSync(`${ledgerPath}.lock`);
  const swallowing = async (o: BatchOrder, c: ModelComplete) => { try { return await threeCalls(o, c); } catch { return "swallowed"; } };
  it.each(["reserve", "settle", "finish"] as const)("a busy ledger at %s halts the batch even when the order swallows the error; no restart may spend", async step => {
    const list = orders(3); ledgerFor(list);
    const { seen, transport } = recording(async tag => { if (step === "settle" && tag === "r0#0") lock(); });
    const runOrder = async (o: BatchOrder, c: ModelComplete) => {
      if (o.requestId !== "r0") return threeCalls(o, c);
      if (step === "reserve") lock();
      const value = await swallowing(o, c);
      if (step === "finish") lock(); else unlock();
      return value;
    };
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 1, transport, runOrder });
    expect(result.halted).toBe("ledger_busy");
    expect(result.outcomes.map(o => o.status)).toEqual(["UNSETTLED", "NOT_STARTED", "NOT_STARTED"]);
    expect(seen.some(tag => !tag.startsWith("r0#"))).toBe(false);
    if (step === "finish") unlock();
    const again = recording();
    await expect(runFactoryBatch({ ledgerPath, orders: list.slice(1), concurrency: 1, transport: again.transport, runOrder: threeCalls })).rejects.toThrow("factory_spend_ledger_poisoned");
    expect(again.seen).toEqual([]);
  });
  it("a claim that finds a damaged ledger halts before any call", async () => {
    const list = orders(3); ledgerFor(list);
    const { seen, transport } = recording();
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 1, transport, runOrder: async (o, c) => {
      const value = await threeCalls(o, c); if (o.requestId === "r0") { const good = readFileSync(ledgerPath, "utf8"); writeFileSync(ledgerPath, good.replace('"capMicros":50000000', '"capMicros":49000000')); } return value; } });
    expect(result.halted).toBe("ledger_integrity");
    expect(result.outcomes.map(o => o.status)).toEqual(["UNSETTLED", "NOT_STARTED", "NOT_STARTED"]);
    expect(seen).toHaveLength(3);
  });
  it("other lanes stop at a reservation failure; a call already sent still records its cost", async () => {
    const list = orders(6); ledgerFor(list);
    let release = () => {}; const slow = new Promise<void>(resolve => { release = resolve; });
    const { seen, transport } = recording(async tag => { if (tag === "r1#0") await slow; });
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 2, transport, runOrder: async (o, c) => {
      if (o.requestId === "r0") { await tick(); lock(); try { return await swallowing(o, c); } finally { unlock(); release(); } }
      return threeCalls(o, c); } });
    expect(result.halted).toBe("ledger_busy");
    expect(seen).toEqual(["r1#0"]);
    expect(readSpendLedger(ledgerPath).calls["r1:1"]).toMatchObject({ status: "SETTLED" });
    expect(result.outcomes.slice(2).every(o => o.status === "NOT_STARTED")).toBe(true);
  });
  it("the stop marker alone blocks a restart when the ledger could not be marked", async () => {
    const list = orders(2); ledgerFor(list);
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 1, transport: recording().transport, runOrder: async (o, c) => { lock(); return swallowing(o, c); } });
    expect(result.halted).toBe("ledger_busy");
    unlock();
    expect(readSpendLedger(ledgerPath).state).toBe("ACTIVE"); expect(existsSync(`${ledgerPath}.halted`)).toBe(true);
    expect(() => acquireSpendOwnership(ledgerPath)).toThrow("factory_spend_ledger_poisoned");
  });

  it("refuses a ledger another run owns, and a 1.0.0 ledger, without any call", async () => {
    const list = orders(2), { seen, transport } = recording(); ledgerFor(list);
    let release = () => {}; const gate = new Promise<void>(resolve => { release = resolve; });
    const running = runFactoryBatch({ ledgerPath, orders: list, concurrency: 1, transport, runOrder: async () => { await gate; return "ok"; } });
    await expect(runFactoryBatch({ ledgerPath, orders: list.slice(1), concurrency: 1, transport, runOrder: threeCalls })).rejects.toThrow("factory_spend_ledger_owned");
    release(); expect((await running).halted).toBeNull();
    expect(() => acquireSpendOwnership(ledgerPath)).not.toThrow(); // a finished run leaves no owner behind
    ledgerPath = join(dir, "old.json");
    initializeSpendLedger(ledgerPath, { approvalId: "old", capUsd: 1, timeZone: "America/New_York", validOn: "2026-12-22", allocations: [{ ...list[0], maxUsd: 1 }] });
    const bytes = readFileSync(ledgerPath, "utf8");
    await expect(runFactoryBatch({ ledgerPath, orders: list.slice(0, 1), concurrency: 1, transport, runOrder: threeCalls })).rejects.toThrow("factory_batch_ledger_version_unsupported");
    expect(readFileSync(ledgerPath, "utf8")).toBe(bytes); expect(seen).toEqual([]);
  });

  it("refuses bad input before any order runs", async () => {
    const list = orders(2); ledgerFor(list);
    const { seen, transport } = recording();
    const run = (over: Partial<Parameters<typeof runFactoryBatch>[0]>) => runFactoryBatch({ ledgerPath, orders: list, concurrency: 1, transport, runOrder: threeCalls, ...over });
    for (const concurrency of [0, 17, 1.5]) await expect(run({ concurrency })).rejects.toThrow("concurrency_invalid");
    await expect(run({ orders: [] })).rejects.toThrow("orders_invalid");
    await expect(run({ orders: [list[0], list[0]] })).rejects.toThrow("orders_invalid");
    await expect(run({ orders: [list[0], { ...list[1], requestHash: "c".repeat(64) }] })).rejects.toThrow("pin_mismatch:r1");
    expect(seen).toEqual([]);
  });

  it("four concurrent real factory packages equal a sequential run, byte for byte", async () => {
    const run = async (concurrency: number, name: string) => {
      ledgerPath = join(dir, name);
      const list = orders(4); ledgerFor(list, () => 10);
      const { transport, runOrder } = referenceOrder(async () => { await tick(1); });
      return runFactoryBatch({ ledgerPath, orders: list, concurrency, transport, runOrder });
    };
    const together = await run(4, "together.json"), alone = await run(1, "alone.json");
    const summary = (r: typeof together) => r.outcomes.map(o => { if (o.status !== "SETTLED") throw new Error(`${o.status}:${o.code}`);
      return JSON.stringify([o.value.packageCompleteness, o.value.packageAssembly.manifest, o.value.result.events]); });
    expect(together.outcomes.every(o => o.status === "SETTLED" && o.value.packageCompleteness.packageComplete)).toBe(true);
    expect(summary(together)).toEqual(summary(alone));
  });

  it.each(["openai", "anthropic"] as const)("%s: a reply from another model stops every order, even with no usage and unreadable content, and no restart may spend", async provider => {
    for (const reply of [{ model: "unpriced" }, {}, { model: "unpriced", usage: { prompt_tokens: -1, input_tokens: "x" }, choices: null, content: 3 }]) {
      rmSync(ledgerPath, { force: true }); rmSync(`${ledgerPath}.halted`, { recursive: true, force: true });
      const list = orders(2); ledgerFor(list);
      const seen: string[] = [];
      const run = () => runFactoryBatch({ ledgerPath, orders: list, concurrency: 1,
        transport: (options, _network, call) => completePinned(options, { baseURL: "https://fixture.invalid/v1", fetch: async () => { seen.push(String(options.messages[0].content)); return Response.json(reply); } }, { ...call, apiKey: "synthetic" }),
        runOrder: async (o, c) => { try { await c({ provider, maxTokens: 20, messages: [{ role: "user", content: o.requestId }] }); } catch { /* an order that hides the error changes nothing */ } } });
      const result = await run();
      expect(result.halted).toBe("model_mismatch"); expect(seen).toEqual(["r0"]);
      const call = readSpendLedger(ledgerPath).calls["r0:1"];
      expect(call).toMatchObject({ status: "UNKNOWN", failureCode: "model_mismatch", actualMicros: null }); expect(call.reservedMicros).toBeGreaterThan(0);
      await expect(run()).rejects.toThrow("factory_spend_ledger_poisoned"); expect(seen).toEqual(["r0"]);
    }
  });
  it("missing usage from the right model still holds only its own order", async () => {
    const list = orders(2); ledgerFor(list);
    const result = await runFactoryBatch({ ledgerPath, orders: list, concurrency: 1,
      transport: (options, _network, call) => completePinned(options, { baseURL: "https://fixture.invalid/v1", fetch: async () => Response.json({ model: PINNED_MODELS.openai.model, choices: [{ finish_reason: "stop", message: { content: "ok" } }],
        ...(options.messages[0].content === "r1" ? { usage: { prompt_tokens: 5, completion_tokens: 3 } } : {}) }) }, { ...call, apiKey: "synthetic" }),
      runOrder: (o, c) => ask(c, o.requestId) });
    expect(result.halted).toBeNull(); expect(readSpendLedger(ledgerPath).allocations.r0.status).toBe("QUARANTINED"); expect(result.outcomes[1].status).toBe("SETTLED");
  });
});
