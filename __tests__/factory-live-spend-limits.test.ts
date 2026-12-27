/**
 * Owner 12-03: verify the $25-per-run and $50-aggregate limits against retries, failures and concurrent runs.
 * Real spend-stop ledger on disk, mock transport only (no key, no provider call, no spend).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { assertJournalsReady, checkLiveAllocation, createLiveCompletion, LIVE_ALLOCATIONS_SCHEMA_VERSION, LIVE_MAX_RUN_USD, LIVE_MAX_TOTAL_USD, replyJournalPath, usageJournalPath } from "@/scripts/content-factory-v4/liveRunCli";
import { initializeSpendLedger, readSpendLedger } from "@/lib/content-factory/v2/spendStop";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";

const SHA = "a".repeat(40), HASH = "c".repeat(64);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function ledger(maxUsd: number) {
  const ledgerPath = path.join(mkdtempSync(path.join(tmpdir(), "t1-limits-")), "ledger.json");
  initializeSpendLedger(ledgerPath, { approvalId: "OWNER-LIMITS-TEST", capUsd: maxUsd, validOn: today(), timeZone: "America/New_York",
    allocations: [{ requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, maxUsd }] });
  return ledgerPath;
}
const ok = (provider: "openai" | "anthropic", inputTokens = 100, outputTokens = 100) =>
  ({ content: "{}", model: PINNED_MODELS[provider].model, tier: "smart" as const, inputTokens, outputTokens, estimatedCostUSD: 0, latencyMs: 0 });
const req = (provider: "openai" | "anthropic", maxTokens: number) => ({ provider, maxTokens, messages: [{ role: "user", content: "synthetic" }] }) as never;
const live = (ledgerPath: string, transport: (o: { provider: string }) => Promise<unknown>) =>
  createLiveCompletion({ ledgerPath, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, transport: transport as never });
const spentMicros = (p: string) => Object.values(readSpendLedger(p).calls).reduce((n, c) => n + (c.actualMicros ?? c.reservedMicros), 0);

describe("per-run cap ($25) includes retries", () => {
  it("retries are further calls on the SAME ledger: once settled spend + the next reservation would exceed the cap, the call is refused before dispatch and the run stays stopped", async () => {
    const p = ledger(0.01); // anthropic 8000-token reservation ~ $0.12 > cap; openai 1000-token ~ $0.0008
    const transport = vi.fn(async (o: { provider: string }) => ok(o.provider as "openai"));
    const complete = live(p, transport);
    for (let attempt = 0; attempt < 3; attempt += 1) await complete(req("openai", 1000)); // author + two retries
    await expect(complete(req("anthropic", 8000))).rejects.toThrow("factory_spend_budget_exceeded_before_dispatch");
    await expect(complete(req("openai", 10))).rejects.toThrow("factory_spend_stopped");
    expect(transport).toHaveBeenCalledTimes(3);
    expect(spentMicros(p)).toBeLessThanOrEqual(0.01 * 1e6);
    expect(readSpendLedger(p).allocations["ALLOC-1"].status).toBe("STOPPED");
  });
  it("the run cap can never exceed $25 and no allocation may exceed $25", () => {
    expect(LIVE_MAX_RUN_USD).toBe(25);
    const file = (usd: number) => ({ schemaVersion: LIVE_ALLOCATIONS_SCHEMA_VERSION, approvalId: "X", capUsd: 50, validFrom: "2026-12-01", validTo: "2026-12-31",
      allocations: [{ id: "A", orderId: "GO-X", sourceCommit: SHA, usd, status: "AVAILABLE" as const }] });
    expect(() => checkLiveAllocation(file(26), { orderId: "GO-X", allocationId: "A", budgetUsd: 25, sourceCommit: SHA, today: "2026-12-03" })).toThrow("budget_over_allocation");
  });
});

describe("paid text is kept when a run stops part way", () => {
  it("writes each reply as it arrives, so a later failed call does not lose it", async () => {
    const p = ledger(1); let n = 0;
    const complete = live(p, async (o) => { if (n++) throw new Error("timeout"); return { ...ok(o.provider as "openai"), content: "first reply" }; });
    await complete(req("openai", 1000)); await expect(complete(req("openai", 1000))).rejects.toThrow();
    const kept = readFileSync(replyJournalPath(p), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(kept).toHaveLength(1); expect(kept[0]).toMatchObject({ call: "ALLOC-1:1", content: "first reply", provider: "openai" });
  });
  it.each([["usage", usageJournalPath], ["reply", replyJournalPath]])("a %s record that cannot be written stops all buying, and the charge stays on the books", async (_name, fileOf) => {
    const p = ledger(1), transport = vi.fn(async (o: { provider: string }) => ok(o.provider as "openai"));
    mkdirSync(fileOf(p)); // a folder in the way: the write really fails
    const complete = live(p, transport);
    for (let attempt = 0; attempt < 3; attempt += 1) await expect(complete(req("openai", 1000))).rejects.toThrow("factory_live_record_failed");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(Object.values(readSpendLedger(p).calls)).toMatchObject([{ status: "SETTLED" }]); expect(spentMicros(p)).toBeGreaterThan(0);
    expect(complete.recordStop()).toBe("factory_live_record_failed"); expect(() => complete.finish()).toThrow("factory_live_record_failed");
  });
  it("a reply that holds a key never reaches the disk, and buying stops", async () => {
    const p = ledger(1), key = "synthetic-key-marker-1234", transport = vi.fn(async (o: { provider: string }) => ({ ...ok(o.provider as "openai"), content: `text ${key}` }));
    const complete = createLiveCompletion({ ledgerPath: p, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, transport: transport as never, keys: { K: key } });
    for (let attempt = 0; attempt < 2; attempt += 1) await expect(complete(req("openai", 1000))).rejects.toThrow("factory_live_key_material_in_reply");
    expect(transport).toHaveBeenCalledTimes(1); expect(existsSync(replyJournalPath(p))).toBe(false);
    expect(readFileSync(usageJournalPath(p), "utf8")).not.toContain(key);
  });
  it("the first copy goes only to a protected folder, and never onto an older journal", () => {
    const root = mkdtempSync(path.join(tmpdir(), "t1-journal-")), good = path.join(root, "artifacts", "factory-live", "ledgers", "a.json");
    expect(() => assertJournalsReady(path.join(root, "public", "a.json"), root)).toThrow("factory_live_journal_not_protected");
    expect(() => assertJournalsReady(path.join(tmpdir(), "elsewhere", "a.json"), root)).toThrow("factory_live_journal_not_protected");
    expect(() => assertJournalsReady(good, root)).not.toThrow();
    mkdirSync(path.dirname(good), { recursive: true }); writeFileSync(replyJournalPath(good), "");
    expect(() => assertJournalsReady(good, root)).toThrow("factory_live_journal_exists");
    const src = readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8").split("export async function runLiveCli")[1];
    expect(src.indexOf("assertJournalsReady(")).toBeGreaterThan(0); expect(src.indexOf("assertJournalsReady(")).toBeLessThan(src.indexOf("createLiveCompletion("));
  });
});

describe("lesson practice buys the lesson prompt only", () => {
  it("any other prompt is refused before the ledger and the provider; the lesson still goes through", async () => {
    const p = ledger(1), transport = vi.fn(async (o: { provider: string }) => ok(o.provider as "openai"));
    const complete = createLiveCompletion({ ledgerPath: p, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, transport: transport as never, lessonPractice: true });
    const ask = (promptKey?: string) => complete({ ...(req("openai", 1000) as object), ...(promptKey ? { aiUsage: { promptKey } } : {}) } as never);
    for (const key of ["factory.v2.assessment", undefined]) await expect(ask(key)).rejects.toThrow("factory_live_practice_prompt_not_allowed");
    expect(transport).not.toHaveBeenCalled(); expect(readSpendLedger(p).calls).toEqual({});
    await ask("curriculum.v2.lesson"); expect(transport).toHaveBeenCalledTimes(1);
  });
  it("the launcher passes the practice scope to the balance and to the gate", async () => {
    const src = (await import("node:fs")).readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8");
    expect(src).toContain('scope: options.lessonPractice ? "LESSON_PRACTICE" : "FULL_PACKAGE" }');
    expect(src).toContain("lessonPractice: options.lessonPractice !== undefined, requestId: auth.allocation.id");
  });
});

describe("failures", () => {
  it("a provider failure poisons the ledger: the reservation stays counted, every later call is refused, and finish() refuses to mark the run complete", async () => {
    const p = ledger(1);
    const transport = vi.fn().mockResolvedValueOnce(ok("openai")).mockRejectedValueOnce(new Error("network_down")).mockResolvedValue(ok("openai"));
    const complete = live(p, transport);
    await complete(req("openai", 500));
    await expect(complete(req("openai", 500))).rejects.toThrow("factory_spend_provider_failed");
    await expect(complete(req("openai", 500))).rejects.toThrow("factory_spend_stopped");
    const l = readSpendLedger(p);
    expect(l.state).toBe("POISONED");
    expect(l.allocations["ALLOC-1"].status).toBe("UNKNOWN");
    expect(Object.values(l.calls).filter((c) => c.status === "UNKNOWN")).toHaveLength(1); // the failed call's reservation still counts
    expect(() => complete.finish()).toThrow();
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("a response whose model does not match the pin stops the run (no silent substitution)", async () => {
    const p = ledger(1);
    const complete = live(p, async () => ({ ...ok("openai"), model: "gpt-4o" }));
    await expect(complete(req("openai", 100))).rejects.toThrow("factory_spend_model_mismatch");
    await expect(complete(req("openai", 100))).rejects.toThrow("factory_spend_stopped");
  });
  it("usage above the reservation (a provider over-reporting tokens) stops the run", async () => {
    const p = ledger(1);
    const complete = live(p, async () => ok("openai", 100, 9_999));
    await expect(complete(req("openai", 100))).rejects.toThrow(/factory_spend_(usage_unknown|usage_exceeds_reservation)/);
  });
});

describe("concurrency", () => {
  it("a second run on the same allocation is refused before any call (the allocation is claimed once)", () => {
    const p = ledger(1);
    live(p, async () => ok("openai"));
    expect(() => live(p, async () => ok("openai"))).toThrow("factory_spend_allocation_already_claimed");
  });
  it("re-initialising an existing ledger (a second run reusing an allocation id) is refused", () => {
    const p = ledger(1);
    expect(() => initializeSpendLedger(p, { approvalId: "X", capUsd: 1, validOn: today(), timeZone: "America/New_York",
      allocations: [{ requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, maxUsd: 1 }] })).toThrow();
  });
  it("concurrent calls within one run never reserve more than the cap in total", async () => {
    const p = ledger(0.0014); // each openai 1000-token call reserves ~ $0.0006 (1,000 x $0.50/M + about 1,100 bytes x $0.10/M); at most 2 fit
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const transport = vi.fn(async () => { await gate; return ok("openai", 10, 10); });
    const complete = live(p, transport);
    const calls = [1, 2, 3, 4].map(() => complete(req("openai", 1000)).then(() => "ok", (e: Error) => e.message));
    await new Promise((r) => setTimeout(r, 20));
    const reserved = Object.values(readSpendLedger(p).calls).reduce((n, c) => n + c.reservedMicros, 0);
    expect(reserved).toBeLessThanOrEqual(0.0014 * 1e6);
    release();
    const results = await Promise.all(calls);
    // ~610 micros reserved per call against a 1,400-micro cap: exactly two dispatch, the third is refused (run STOPPED), the fourth is stopped.
    expect(results.filter((r) => r === "ok")).toHaveLength(2);
    expect(results.filter((r) => r !== "ok")).toEqual(["factory_spend_budget_exceeded_before_dispatch", "factory_spend_stopped"]);
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("the aggregate cap holds across concurrent runs because allocations are pre-partitioned: the allocation file can never sum above $50", () => {
    expect(LIVE_MAX_TOTAL_USD).toBe(50);
    const two = { schemaVersion: LIVE_ALLOCATIONS_SCHEMA_VERSION, approvalId: "X", capUsd: 50, validFrom: "2026-12-01", validTo: "2026-12-31",
      allocations: [{ id: "A", orderId: "GO-X", sourceCommit: SHA, usd: 25, status: "AVAILABLE" as const }, { id: "B", orderId: "GO-Y", sourceCommit: SHA, usd: 25.01, status: "AVAILABLE" as const }] };
    expect(() => checkLiveAllocation(two, { orderId: "GO-X", allocationId: "A", budgetUsd: 25, sourceCommit: SHA, today: "2026-12-03" })).toThrow("allocations_over_cap");
  });
});
