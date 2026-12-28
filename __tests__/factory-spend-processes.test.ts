import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { initializeSpendLedger, readSpendLedger } from "@/lib/content-factory/v2/spendStop";

const worker = `
  const { createSpendStoppedCompletion } = require("./lib/content-factory/v2/spendStop.ts");
  Date.now = () => Date.parse("2026-12-21T15:00:00Z");
  process.once("message", async (input) => {
    const run = createSpendStoppedCompletion({
      ...input,
      complete: async () => ({
        model: "${PINNED_MODELS.openai.model}", content: "synthetic", inputTokens: 1, outputTokens: 1
      })
    });
    for (let i = 0; i < 20; i++) {
      await run.complete({ provider: "openai", maxTokens: 2, messages: [{role:"user",content:"sample"}] });
    }
    run.finish();
    process.disconnect();
  });
  process.send("ready");
`;

it("settles forty calls across two processes sharing one ledger", async () => {
  const directory = mkdtempSync(join(tmpdir(), "factory-shared-spend-"));
  const ledgerPath = join(directory, "ledger.json");
  const pins = { orderId: "order", sourceCommit: "a".repeat(40), requestHash: "c".repeat(64) };
  const allocations = ["first", "second"].map(requestId => ({ ...pins, requestId, maxUsd: 1 }));
  const validOn = "2026-12-21";
  const children = [];
  try {
    initializeSpendLedger(ledgerPath, { approvalId: "synthetic", capUsd: 2, validOn, timeZone: "America/New_York", allocations });
    for (const allocation of allocations) {
      const child = spawn(process.execPath, ["--require", "tsx/cjs", "-e", worker], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
      const finished = new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", resolve);
      });
      const ready = Promise.race([
        new Promise<void>(resolve => child.once("message", () => resolve())),
        finished.then(code => { throw Error("Worker exited before release: " + code); }),
      ]);
      children.push({ child, finished, ready, allocation });
    }
    await Promise.all(children.map(entry => entry.ready));
    for (const { child, allocation } of children) child.send({ ledgerPath, ...allocation });
    expect(await Promise.all(children.map(entry => entry.finished))).toEqual([0, 0]);
    const ledger = readSpendLedger(ledgerPath);
    expect(ledger.state).toBe("ACTIVE");
    expect(Object.values(ledger.allocations).map(a => a.status)).toEqual(["COMPLETED", "COMPLETED"]);
    expect(Object.values(ledger.calls)).toHaveLength(40);
    expect(Object.values(ledger.calls).every(call => call.status === "SETTLED")).toBe(true);
  } finally {
    for (const { child } of children) if (child.exitCode === null) child.kill();
    await Promise.allSettled(children.map(entry => entry.finished));
    rmSync(directory, { recursive: true, force: true });
  }
}, 30000);
