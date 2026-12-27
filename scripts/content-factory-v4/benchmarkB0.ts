/**
 * Factory benchmark B0 (CoS investigation 12-22 section 9; owner D-2). Real factory pipeline + real spend ledger + mock
 * provider with injected latency. $0: no network, no key, FIXTURE provenance. Measures ORCHESTRATION only, never content
 * quality, acceptance rate or vendor latency. One stage per process, so the shared test slot is released between stages.
 *   npx tsx scripts/content-factory-v4/benchmarkB0.ts <lanes> <packages> [none|defect|truncation|unknown-settlement|slow-60s]
 */
import { mkdtempSync, rmSync } from "node:fs";
import { cpus, freemem, tmpdir } from "node:os";
import { join } from "node:path";
import { digest } from "@/lib/content-factory/v2/blueprint";
import { runFactoryBatch, type BatchOrder } from "@/lib/content-factory/v2/concurrentBatch";
import { initializeSpendLedger, readSpendLedger } from "@/lib/content-factory/v2/spendStop";
import { referenceOrder } from "@/__tests__/fixtures/factory/reference/runReferenceWith";

const SCALE = 100; // 1 real second = 10 ms here
const CALL_SECONDS = 20;
const UNKNOWN_AT = 100; // batch-wide dispatch number that loses its connection
const FAULTS = ["none", "defect", "truncation", "unknown-settlement", "slow-60s"] as const;
type Fault = (typeof FAULTS)[number];
const freeMb = () => Math.round(freemem() / 1048576);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function stage(lanes: number, packages: number, fault: Fault) {
  const dir = mkdtempSync(join(tmpdir(), "factory-b0-"));
  try {
    const ledgerPath = join(dir, "ledger.json");
    const orders: BatchOrder[] = Array.from({ length: packages }, (_, i) => ({ requestId: `b0-${i}`, orderId: `order-${i}`, sourceCommit: "a".repeat(40), requestHash: "b".repeat(64) }));
    initializeSpendLedger(ledgerPath, { approvalId: "B0-MOCK", capUsd: 50, validOn: today(), timeZone: "America/New_York",
      policy: fault === "slow-60s" ? { callTimeoutMs: 900 } : {}, // 900 ms is the 90 s maximum at this scale
      allocations: orders.map((o) => ({ ...o, maxUsd: 1.5 })) });
    const { transport, runOrder } = referenceOrder(async () => {});
    let dispatched = 0, lowestFreeMb = freeMb();
    const faulty = packages > 1 ? "b0-1" : "b0-0"; // defect and truncation hit one order, on its third call
    const freeMbBefore = freeMb(), started = performance.now(), cpu = process.cpuUsage();
    const result = await runFactoryBatch({ ledgerPath, orders, concurrency: lanes,
      transport: async (options) => {
        const nth = ++dispatched;
        await new Promise((resolve) => setTimeout(resolve, ((fault === "slow-60s" ? 60 : CALL_SECONDS) * 1000) / SCALE));
        if (fault === "unknown-settlement" && nth === UNKNOWN_AT) throw new Error("injected_connection_loss");
        return transport(options);
      },
      runOrder: async (order, complete) => {
        let calls = 0;
        const proof = await runOrder(order, async (options) => {
          const hit = ++calls === 3 && order.requestId === faulty;
          if (hit && fault === "defect") throw new Error("injected_package_defect");
          const answer = await complete(options);
          return hit && fault === "truncation" ? { ...answer, outputTokens: options.maxTokens ?? 512 } : answer;
        });
        lowestFreeMb = Math.min(lowestFreeMb, freeMb());
        if (proof.result.status === "FAILED") throw new Error("package_failed");
        const events = proof.result.events;
        return { calls, complete: proof.packageCompleteness.packageComplete, bytes: digest("b0", { manifest: proof.packageAssembly.manifest, events }),
          chain: events.every(({ eventHash, ...body }, i) => body.sequence === i + 1 && body.previousHash === (events[i - 1]?.eventHash ?? null) && eventHash === digest("factory-event/2.0.0", body)) };
      },
    });
    const wallMs = Math.round(performance.now() - started), used = process.cpuUsage(cpu);
    const ledger = readSpendLedger(ledgerPath), calls = Object.values(ledger.calls);
    const settled = result.outcomes.flatMap((o) => (o.status === "SETTLED" ? [o.value] : []));
    const count = (status: string) => calls.filter((c) => c.status === status).length;
    return { lanes, packages, fault, halted: result.halted, wallMs, cpuMs: Math.round((used.user + used.system) / 1000), dispatched,
      freeMb: { before: freeMbBefore, lowest: lowestFreeMb, after: freeMb() }, rssMb: Math.round(process.memoryUsage().rss / 1048576),
      outcomes: Object.fromEntries([...new Set(result.outcomes.map((o) => o.status))].map((s) => [s, result.outcomes.filter((o) => o.status === s).length])),
      codes: [...new Set(result.outcomes.flatMap((o) => (o.code ? [o.code] : [])))],
      ledger: { state: ledger.state, settled: count("SETTLED"), reserved: count("RESERVED"), unknown: count("UNKNOWN") },
      everyDispatchRecordedOnce: dispatched === calls.length, callsPerPackage: [...new Set(settled.map((s) => s.calls))].sort(),
      allComplete: settled.every((s) => s.complete), auditChainsLinear: settled.every((s) => s.chain), distinctPackageBytes: new Set(settled.map((s) => s.bytes)).size };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function main() {
  const [lanes, packages] = process.argv.slice(2, 4).map(Number), fault = (process.argv[4] ?? "none") as Fault;
  if (!Number.isInteger(lanes) || !Number.isInteger(packages) || packages < 1 || packages > 33 || !FAULTS.includes(fault)) throw new Error("usage: benchmarkB0.ts <lanes> <packages 1-33> [fault]");
  await stage(1, 1, "none"); // warm-up, not reported
  const r = await stage(lanes, packages, fault);
  const ok = r.everyDispatchRecordedOnce && (fault !== "none" ||
    (!r.halted && r.outcomes.SETTLED === packages && r.allComplete && r.auditChainsLinear && r.distinctPackageBytes === 1));
  console.log(JSON.stringify({ ok, node: process.version, cpus: cpus().length, scale: `1:${SCALE}`, callSeconds: fault === "slow-60s" ? 60 : CALL_SECONDS, ...r }));
  if (!ok) process.exitCode = 1;
}
main().catch((error) => { console.error(error); process.exit(1); });
