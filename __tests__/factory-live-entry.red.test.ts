/**
 * Factory controlled live entry point (CoS 12-03 routing of the owner's "all new runs go through the new factory").
 * BUILD ONLY: no key, no spend, no run. Every test uses a mock transport; no provider SDK is reached.
 * Gates, in order, before the first model call:
 *   1. --live arguments, independent routing, budget <= 25 per run
 *   2. reviewed-order registry (resolveReviewedOrder)
 *   3. plan-level live eligibility (isPlanLiveEligible: no blocking problem AND no timed delivery pending)
 *   4. owner allocation (cap <= $50 total, order + source commit pinned, window, AVAILABLE, budget <= allocation)
 *   5. provider keys only from a git-ignored, untracked local env file; values never logged or written
 *   6. every call through the spend-stop ledger (hard stop on breach); output AI_DRAFT_ONLY, never published
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import {
  parseLiveArguments, assertLiveRouting, checkLiveAllocation, loadProviderKeys, authorizeLiveRun, createLiveCompletion, assertNoKeyMaterial,
  LIVE_ALLOCATIONS_SCHEMA_VERSION, LIVE_DELIVERABILITY,
} from "@/scripts/content-factory-v4/liveRunCli";
import { parseProofArguments } from "@/scripts/content-factory-v4/modelProofCli";
import { isLiveEligible, isPlanLiveEligible, type PlanValidation } from "@/lib/content-factory/v2/packageContract";
import { initializeSpendLedger, readSpendLedger } from "@/lib/content-factory/v2/spendStop";

const SHA = "a".repeat(40);
const base = ["--live", "--order", "GO-G04-MATH-FRACTIONS-OBJ4-T", "--allocation", "ALLOC-1", "--budget-usd", "5",
  "--providers", "author=openai,evaluate=anthropic,critique=anthropic", "--env-file", ".env.factory.local", "--out", "artifacts/factory-live/run-1"];
const day = "2026-12-03";
const allocations = (over: Record<string, unknown> = {}, row: Record<string, unknown> = {}) => ({
  schemaVersion: LIVE_ALLOCATIONS_SCHEMA_VERSION, approvalId: "OWNER-LIVE-TEST", capUsd: 50, validFrom: day, validTo: day,
  allocations: [{ id: "ALLOC-1", orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T", sourceCommit: SHA, usd: 10, status: "AVAILABLE", ...row }], ...over });
const opts = () => parseLiveArguments(base);

describe("0. receipt deliverability (CoS 12-03)", () => {
  it("every live summary states the output is undeliverable until G0", () => {
    expect(LIVE_DELIVERABILITY).toBe("AI_DRAFT_ONLY_UNDELIVERABLE_UNTIL_G0");
    expect(readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8")).toContain("deliverability: LIVE_DELIVERABILITY");
  });
});

describe("1. arguments", () => {
  it("the fixture CLI still refuses --live (the live path is a separate, gated entry)", () => {
    expect(() => parseProofArguments(["--live"])).toThrow("factory_live_execution_not_authorized");
  });
  it("requires --live, an allocation, an env file and a budget <= 25; author OpenAI, reviewers Anthropic only (owner B2 12-03)", () => {
    expect(opts()).toMatchObject({ mode: "LIVE", order: "GO-G04-MATH-FRACTIONS-OBJ4-T", allocation: "ALLOC-1", usd: 5 });
    expect(() => parseLiveArguments(base.slice(1))).toThrow("factory_live_flag_required");
    expect(() => parseLiveArguments(base.filter((_, i) => i !== 3 && i !== 4))).toThrow();
    expect(() => parseLiveArguments(base.map((a) => (a === "5" ? "26" : a)))).toThrow();
    expect(() => parseLiveArguments(base.map((a) => (a.startsWith("author=") ? "author=openai,evaluate=anthropic,critique=grok" : a)))).toThrow("factory_live_provider_not_allowed:critique=grok");
    expect(() => parseLiveArguments(base.map((a) => (a.startsWith("author=") ? "author=anthropic,evaluate=openai,critique=openai" : a)))).toThrow("factory_live_provider_not_allowed:author=anthropic");
    expect(() => parseLiveArguments(base.map((a) => (a.startsWith("author=") ? "author=openai,evaluate=openai,critique=anthropic" : a)))).toThrow("factory_live_provider_not_allowed:evaluate=openai");
  });
});

describe("3. plan-level live eligibility is the plan half of isLiveEligible", () => {
  const plan = (deliveryPending: string[], problems: string[] = []) => ({ valid: problems.length === 0, problems, components: {}, deliveryPending }) as unknown as PlanValidation;
  it("timed delivery pending -> not eligible; nothing pending and no problems -> eligible", () => {
    expect(isPlanLiveEligible(plan(["D-RET:x"]))).toBe(false);
    expect(isPlanLiveEligible(plan([]))).toBe(true);
    expect(isPlanLiveEligible(plan([], ["profile_missing:x"]))).toBe(false);
  });
  it("isLiveEligible = plan eligible AND a checkPackageV2 PASS without draft policies", () => {
    expect(isLiveEligible(plan([]), { status: "PASS" })).toBe(true);
    expect(isLiveEligible(plan([]), null)).toBe(false);
    expect(isLiveEligible(plan(["D-RET:x"]), { status: "PASS" })).toBe(false);
  });
});

describe("4. owner allocation", () => {
  const ok = { orderId: "GO-G04-MATH-FRACTIONS-OBJ4-T", allocationId: "ALLOC-1", budgetUsd: 5, sourceCommit: SHA, today: day };
  it("accepts a matching AVAILABLE allocation inside its window", () => {
    expect(checkLiveAllocation(allocations(), ok)).toMatchObject({ id: "ALLOC-1", usd: 10 });
  });
  it.each([
    ["cap over $50", allocations({ capUsd: 51 }), ok],
    ["allocations sum over the cap", allocations({ capUsd: 5 }), ok],
    ["budget over the allocation", allocations(), { ...ok, budgetUsd: 11 }],
    ["order mismatch", allocations({}, { orderId: "GO-OTHER" }), ok],
    ["source commit mismatch", allocations({}, { sourceCommit: "b".repeat(40) }), ok],
    ["outside the window", allocations(), { ...ok, today: "2026-12-04" }],
    ["already claimed", allocations({}, { status: "CLAIMED" }), ok],
    ["unknown allocation id", allocations(), { ...ok, allocationId: "ALLOC-2" }],
    ["no allocations recorded", allocations({ allocations: [] }), ok],
  ])("refuses: %s", (_label, file, input) => {
    expect(() => checkLiveAllocation(file, input)).toThrow(/^factory_live_allocation_refused/);
  });
});

describe("5. provider keys", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "t1-live-keys-"));
  const file = path.join(dir, ".env.factory.local");
  const madeUp = (name: string) => ["made", "up", name].join("-"); // built here, so that no scanner takes it for a real key
  writeFileSync(file, `ANTHROPIC_API_KEY=${madeUp("one")}\nOPENAI_API_KEY=${madeUp("two")}\nUNRELATED=keep-out\n`);
  it("reads only the keys the routed providers need", () => {
    const keys = loadProviderKeys(file, ["anthropic", "openai"], { isIgnoredUntracked: () => true });
    expect(Object.keys(keys).sort()).toEqual(["ANTHROPIC_API_KEY", "OPENAI_API_KEY"]);
  });
  it("refuses a file that is not git-ignored and untracked, before reading it", () => {
    expect(() => loadProviderKeys(file, ["anthropic"], { isIgnoredUntracked: () => false })).toThrow("factory_live_env_file_not_ignored");
  });
  it("a missing key is refused and the error never contains any key value", () => {
    let message = "";
    try { loadProviderKeys(file, ["anthropic", "grok"], { isIgnoredUntracked: () => true }); } catch (e) { message = String((e as Error).message); }
    expect(message).toBe("factory_live_provider_key_missing:grok");
    expect(message).not.toContain(madeUp("one"));
  });
  it("real git check: a tracked file (package.json) is refused; an ignored path in this repo passes the check (then is read)", () => {
    expect(() => loadProviderKeys("package.json", ["openai"])).toThrow("factory_live_env_file_not_ignored");
    expect(() => loadProviderKeys(".env.t1-test-nonexistent.local", ["openai"])).toThrow("factory_live_env_file_unreadable");
  });
  it("evidence containing a key value is refused before writing", () => {
    expect(() => assertNoKeyMaterial({ "proof.json": `x ${madeUp("a-long-test-value")} y` }, { OPENAI_API_KEY: madeUp("a-long-test-value") })).toThrow("factory_live_key_material_in_evidence");
    expect(() => assertNoKeyMaterial({ "proof.json": "clean" }, { OPENAI_API_KEY: madeUp("a-long-test-value") })).not.toThrow();
  });
});

describe("2+3. gates run before any key read or model call", () => {
  it("an unregistered order is refused; no key loader and no transport call", async () => {
    const loadKeys = vi.fn(), transport = vi.fn();
    await expect(authorizeLiveRun(parseLiveArguments(base.map((a) => (a === "GO-G04-MATH-FRACTIONS-OBJ4-T" ? "GO-G04-NOT-REGISTERED" : a))),
      { repositoryCommit: SHA, allocations: allocations({}, { orderId: "GO-G04-NOT-REGISTERED" }), today: day, loadKeys, transport })).rejects.toThrow();
    expect(loadKeys).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
  it("the owner routing (GPT author, Claude reviewers) passes the unchanged independence rule", async () => {
    expect(() => assertLiveRouting(opts())).not.toThrow();
  });
  it("the G4 Fractions order is refused while its timed components await D-RET delivery; no key read, no call", async () => {
    const loadKeys = vi.fn(), transport = vi.fn();
    const pass = await authorizeLiveRun(opts(), { repositoryCommit: SHA, allocations: allocations(), today: day, loadKeys, transport })
      .then(() => "AUTHORIZED", (e: Error) => e.message);
    expect(pass).not.toBe("AUTHORIZED");
    expect(loadKeys).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("6. spend stop is the only transport path", () => {
  it("both providers share one ledger: an Anthropic reviewer call after an OpenAI author call is charged to the same allocation", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "t1-live-two-"));
    const ledgerPath = path.join(dir, "spending-stop.json");
    initializeSpendLedger(ledgerPath, { approvalId: "OWNER-LIVE-TEST", capUsd: 1, validOn: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
      timeZone: "America/New_York", allocations: [{ requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: "c".repeat(64), maxUsd: 1 }] });
    const model = { openai: PINNED_MODELS.openai.model, anthropic: PINNED_MODELS.anthropic.model } as Record<string, string>;
    const transport = vi.fn(async (o: { provider: string }) => ({ content: "{}", model: model[o.provider], tier: "smart" as const, inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0, latencyMs: 0 }));
    const complete = createLiveCompletion({ ledgerPath, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: "c".repeat(64), transport: transport as never });
    await complete({ provider: "openai", maxTokens: 50, messages: [{ role: "user", content: "a" }] } as never);
    await complete({ provider: "anthropic", maxTokens: 50, messages: [{ role: "user", content: "b" }] } as never);
    const calls = Object.values(readSpendLedger(ledgerPath).calls);
    expect(calls.map((c) => c.provider)).toEqual(["openai", "anthropic"]);
    expect(calls.every((c) => c.requestId === "ALLOC-1" && c.status === "SETTLED")).toBe(true);
  });
  it("a call whose reservation exceeds the allocation is stopped before dispatch, and the run stays stopped", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "t1-live-spend-"));
    const ledgerPath = path.join(dir, "spending-stop.json");
    initializeSpendLedger(ledgerPath, { approvalId: "OWNER-LIVE-TEST", capUsd: 0.001, validOn: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
      timeZone: "America/New_York", allocations: [{ requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: "c".repeat(64), maxUsd: 0.001 }] });
    const transport = vi.fn();
    const complete = createLiveCompletion({ ledgerPath, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: "c".repeat(64), transport });
    const call = () => complete({ provider: "openai", maxTokens: 8000, messages: [{ role: "user", content: "synthetic" }] } as never);
    await expect(call()).rejects.toThrow("factory_spend_budget_exceeded_before_dispatch");
    await expect(call()).rejects.toThrow("factory_spend_stopped");
    await expect(complete({ provider: "grok", maxTokens: 10, messages: [{ role: "user", content: "x" }] } as never)).rejects.toThrow("factory_live_provider_not_allowed:grok");
    expect(transport).not.toHaveBeenCalled();
    expect(readSpendLedger(ledgerPath).allocations["ALLOC-1"].status).toBe("STOPPED");
    expect(existsSync(ledgerPath) && readFileSync(ledgerPath, "utf8")).not.toContain("synthetic");
  });
});
