/** A reply that was billed but cannot be used: its cost is settled and its content is refused. Mock only, $0. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runFactoryBatch } from "@/lib/content-factory/v2/concurrentBatch";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { initializeSpendLedger, readSpendLedger } from "@/lib/content-factory/v2/spendStop";
import { referenceOrder } from "./fixtures/factory/reference/runReferenceWith";

let dir: string; beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "factory-unusable-")); }); afterEach(() => rmSync(dir, { recursive: true, force: true }));
const order = { requestId: "r0", orderId: "o0", sourceCommit: "a".repeat(40), requestHash: "b".repeat(64) };
const reasons = ["truncated", "refused", "empty", "incomplete"] as const;

describe("a billed reply that cannot be used", () => {
  it.each(reasons)("%s: the known cost settles; the order is not quarantined and the ledger stays usable", async unusable => {
    const ledgerPath = join(dir, "ledger.json");
    initializeSpendLedger(ledgerPath, { approvalId: "synthetic", capUsd: 1, timeZone: "America/New_York", policy: {}, allocations: [{ ...order, maxUsd: 1 }],
      validOn: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) });
    const result = await runFactoryBatch({ ledgerPath, orders: [order], concurrency: 1,
      transport: async () => ({ content: "", unusable, model: PINNED_MODELS.openai.model, tier: "smart" as const, inputTokens: 10, outputTokens: 10, estimatedCostUSD: 0 }),
      runOrder: async (_o, complete) => (await complete({ provider: "openai", maxTokens: 20, messages: [{ role: "user", content: "x" }] })).unusable });
    expect(result.outcomes[0]).toMatchObject({ status: "SETTLED", value: unusable });
    expect(readSpendLedger(ledgerPath)).toMatchObject({ state: "ACTIVE", calls: { "r0:1": { status: "SETTLED" } } });
  });

  // The content itself is the valid reference answer, so only the reply's own status can cause the refusal.
  it.each([["factory.v2.assessment_designer", false], ["curriculum_v2", false], ["factory.v2.answer-key-solver", true], ["factory.v2.rubric-reviewer", true]])("a cut-off reply to %s never reaches the package, and every call keeps its receipt (reviewer: %s, which ends the run)", async (key, reviewer) => {
    const { transport, runOrder } = referenceOrder(async () => {});
    let hit = 0;
    const run = runOrder(order, async o => {
      const reply = await transport(o);
      if (!`${o.aiUsage?.promptKey} ${o.aiUsage?.requestType}`.includes(key)) return reply;
      hit++; return { ...reply, unusable: "truncated" as const };
    });
    if (reviewer) { await expect(run).rejects.toThrow("factory_reply_unusable:truncated"); expect(hit).toBe(1); return; }
    const proof = await run;
    expect(hit).toBeGreaterThan(0);
    expect(proof.receipts.every(r => r.status === "COMPLETED" && r.estimatedCostUSD !== null)).toBe(true);
    expect(proof.packageCheck.status).not.toBe("PASS");
  });
  it("one cut-off resource is repaired alone, once, under its own code", async () => {
    const { transport, runOrder } = referenceOrder(async () => {});
    let first = true, calls = 0;
    const proof = await runOrder(order, async o => {
      calls++; const reply = await transport(o);
      if (first && o.aiUsage?.promptKey === "factory.v2.assessment_designer") { first = false; return { ...reply, unusable: "refused" as const }; }
      return reply;
    });
    const plain = referenceOrder(async () => {}); let usual = 0;
    const reference = await plain.runOrder(order, async o => { usual++; return plain.transport(o); });
    expect(calls).toBe(usual + 1);
    expect(proof.packageCheck.status).toBe(reference.packageCheck.status);
    expect(proof.result.events.some(e => e.status === "RETRY_REQUIRED" && /^reply_refused:/.test(e.error ?? ""))).toBe(true);
  });
});
