/**
 * Atlas factory REVISE #3 (b9eb6850): per-call token/model/cost evidence must survive a partial failure. Atlas's control: after
 * an exception with paid SETTLED calls, the summary reported tokens 0/0 and no receipts although spend was positive. Usage is
 * now persisted at each settlement in a fsync'd journal next to the spend ledger (the CoS-adopted spending stop is unchanged),
 * the summary is derived from ledger + journal rather than from a successful proof, and unavailable usage is marked explicitly, never reported as 0. Mock transport
 * only: no key, no provider, no spend.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createLiveCompletion, readUsageJournal, summarizeLedgerUsage, usageJournalPath } from "@/scripts/content-factory-v4/liveRunCli";
import { initializeSpendLedger, readSpendLedger } from "@/lib/content-factory/v2/spendStop";

const SHA = "a".repeat(40), HASH = "c".repeat(64);
const ledgerAt = () => {
  const ledgerPath = path.join(mkdtempSync(path.join(tmpdir(), "t1-usage-")), "ledger.json");
  initializeSpendLedger(ledgerPath, { approvalId: "OWNER-TEST", capUsd: 5, validOn: new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()),
    timeZone: "America/New_York", allocations: [{ requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, maxUsd: 5 }] });
  return ledgerPath;
};
describe("usage survives a partial failure", () => {
  it("each settled call persists its token usage in the journal at settlement", async () => {
    const ledgerPath = ledgerAt();
    const { PINNED_MODELS } = await import("@/lib/ai/pinnedCompletion");
    const transport = async (req: { provider: "openai" | "anthropic" }) => ({ content: "{}", model: PINNED_MODELS[req.provider].model, inputTokens: 12, outputTokens: 3 });
    const complete = createLiveCompletion({ ledgerPath, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, transport: transport as never });
    await complete({ provider: "openai", maxTokens: 50, messages: [{ role: "user", content: "a" }] } as never);
    expect(Object.values(readSpendLedger(ledgerPath).calls).map((c) => c.status)).toEqual(["SETTLED"]);
    expect(readUsageJournal(ledgerPath)).toMatchObject([{ provider: "openai", inputTokens: 12, outputTokens: 3 }]);
  });

  it("Atlas's control: two settled calls then an exception -> the summary keeps their tokens and cost, and marks usage incomplete", async () => {
    const ledgerPath = ledgerAt();
    const { PINNED_MODELS } = await import("@/lib/ai/pinnedCompletion");
    let n = 0;
    const transport = async (req: { provider: "openai" | "anthropic" }) => {
      n += 1;
      if (n === 3) throw new Error("provider exploded mid-run");
      return { content: "{}", model: PINNED_MODELS[req.provider].model, inputTokens: n * 10, outputTokens: n * 4 };
    };
    const complete = createLiveCompletion({ ledgerPath, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, transport: transport as never });
    await complete({ provider: "openai", maxTokens: 50, messages: [{ role: "user", content: "a" }] } as never);
    await complete({ provider: "anthropic", maxTokens: 50, messages: [{ role: "user", content: "b" }] } as never);
    await expect(complete({ provider: "openai", maxTokens: 50, messages: [{ role: "user", content: "c" }] } as never)).rejects.toThrow();

    const usage = summarizeLedgerUsage(readSpendLedger(ledgerPath), readUsageJournal(ledgerPath));
    expect(usage.tokens).toEqual({ input: 30, output: 12, complete: false, unknownCalls: 1 });
    expect(usage.spentUsd).toBeGreaterThan(0);
    expect(usage.usage.map((u) => [u.provider, u.inputTokens, u.outputTokens])).toEqual([["openai", 10, 4], ["anthropic", 20, 8]]);
    expect(usage.calls.find((c) => c.status === "UNKNOWN")).toMatchObject({ actualUsd: null });
  });

  it("all calls settled and then an exception outside the provider -> complete usage, never 0", async () => {
    const ledgerPath = ledgerAt();
    const { PINNED_MODELS } = await import("@/lib/ai/pinnedCompletion");
    const transport = async (req: { provider: "openai" | "anthropic" }) => ({ content: "{}", model: PINNED_MODELS[req.provider].model, inputTokens: 7, outputTokens: 2 });
    const complete = createLiveCompletion({ ledgerPath, requestId: "ALLOC-1", orderId: "GO-X", sourceCommit: SHA, requestHash: HASH, transport: transport as never });
    await complete({ provider: "openai", maxTokens: 50, messages: [{ role: "user", content: "a" }] } as never);
    expect(summarizeLedgerUsage(readSpendLedger(ledgerPath), readUsageJournal(ledgerPath)).tokens).toEqual({ input: 7, output: 2, complete: true, unknownCalls: 0 });
    // A crash between settlement and the journal append leaves a settled call without usage: incomplete, not 0-and-complete.
    writeFileSync(usageJournalPath(ledgerPath), "");
    expect(summarizeLedgerUsage(readSpendLedger(ledgerPath), readUsageJournal(ledgerPath)).tokens).toEqual({ input: 0, output: 0, complete: false, unknownCalls: 1 });
  });

  it("the live summary takes tokens from the ledger (not from a successful proof) and marks a missing partial output explicitly", () => {
    const src = readFileSync("scripts/content-factory-v4/liveRunCli.ts", "utf8");
    const summary = src.slice(src.indexOf("const summary = finalizeRunAdmission({"), src.indexOf("const files: Record<string, string>"));
    expect(summary.length).toBeGreaterThan(100); // the marker must be found (a -1 slice would silently test nothing)
    expect(summary).toContain("tokens: usage.tokens");
    expect(summary).not.toMatch(/receipts\.reduce/);
    expect(summary).toMatch(/partialOutput: complete\.recordStop\(\) \? "INCOMPLETE_RECORDS" : factory \? "NONE" : existsSync\(replyJournalPath\(ledgerPath\)\) \? "UNCHECKED_REPLIES" : "UNAVAILABLE"/);
  });
});
