import { createHash } from "node:crypto";

type BridgeFiles = { entry: string; workflow: string; allocations: string; spendStop: string };
const baseline = {
  entry: "6f028c85c603f05bc8bfb5bfe8a3634a4763ef74",
  workflow: "929183a149e31d79e2c527fc72bc15d1025403f5",
  allocations: "34bbabbeb5e810c1d0df2a7092729e2eebec52d2",
};
const currentBaseline = {
  entry: "ba4bd5586aeff28b9bbe15bad75701ef3e0f0d5d",
  workflow: "37edb19d56284565a00a3191c244eca169a39fe7",
  allocations: "1970b364bb80df72261e7a80752f3f39e966a04a",
};
const blob = (text: string) => createHash("sha1").update(`blob ${Buffer.byteLength(text)}\0`).update(text).digest("hex");

/** Prepare a patch to the existing CoS harness. This neither dispatches nor authorizes a job. */
export function buildFactoryLiveSpendBridge(input: BridgeFiles, revision: "V1" | "CURRENT" = "V1"): BridgeFiles {
  const expected = revision === "CURRENT" ? currentBaseline : baseline;
  for (const name of ["entry", "workflow", "allocations"] as const) {
    if (blob(input[name]) !== expected[name]) throw new Error(`factory_live_baseline_changed:${name}`);
  }
  let entry = input.entry.replace('import path from "path";', `import path from "path";
import { createHash } from "node:crypto";
import { initializeSpendLedger, createSpendStoppedCompletion, readSpendLedger } from "./spend-stop";`);
  entry = entry.replace('type Plan = { mode:', 'type Plan = { sha: string; allocation_id: string; request: string; mode:');
  const start = entry.indexOf("const complete: ModelComplete = async (request) => {");
  const end = entry.indexOf("\n\nconst started = Date.now();", start);
  if (start < 0 || end < 0) throw new Error("factory_live_baseline_completion_missing");
  entry = entry.slice(0, start) + `// The CoS allocation ledger and one-shot reservation branch remain the aggregate authority.
// This journal can only consume the allocation already selected by that trusted plan.
const upstream = JSON.parse(readFileSync(path.join(path.dirname(process.argv[2]), "allocations.json"), "utf8"));
const allocation = upstream.allocations.find((row: { id: string }) => row.id === plan.allocation_id);
${revision === "CURRENT" ? `const authorizationDay = new Intl.DateTimeFormat("en-CA", {timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit"}).format(new Date());
if (plan.mode === "live" && (authorizationDay < upstream.validFrom || authorizationDay > upstream.validTo ||
  !Number.isFinite(Date.parse(plan.expires_at_utc ?? "")) || Date.parse(plan.expires_at_utc!) !== Date.parse(upstream.expiresAtUtc)))
  throw new Error("factory_live_allocation_refused");
` : ""}if (plan.mode === "live" && (
  !upstream.acceptedSourceShas.includes(plan.sha) || !allocation || allocation.status !== "AVAILABLE" ||
  allocation.orderId !== plan.order_id || plan.budget_usd > allocation.usd ||
  upstream.capUsd > 50 || upstream.allocations.reduce((sum: number, row: { usd: number }) => sum + row.usd, 0) > upstream.capUsd
)) throw new Error("factory_live_allocation_refused");
const requestHash = createHash("sha256").update(canonicalizeJson(plan)).digest("hex");
const requestId = plan.mode === "live" ? plan.allocation_id : "MOCK:" + requestHash;
const ledgerPath = path.join(out, "spending-stop.json");
initializeSpendLedger(ledgerPath, { approvalId: plan.mode === "live" ? ${revision === "CURRENT" ? '`LIVE2:${upstream.validFrom}:${upstream.validTo}`' : '"LIVE1:2026-11-06"'} : "MOCK:ONLY",
  capUsd: plan.budget_usd,
  validOn: plan.mode === "live" ? ${revision === "CURRENT" ? "authorizationDay" : "upstream.validOn"} : new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()),
  timeZone: upstream.timeZone,
  allocations: [{ requestId, orderId: plan.order_id, sourceCommit: plan.sha, requestHash, maxUsd: plan.budget_usd }] });
const spending = createSpendStoppedCompletion({ ledgerPath, requestId, orderId: plan.order_id,
  sourceCommit: plan.sha, requestHash, complete: completePinned });
const complete: ModelComplete = spending.complete;` + entry.slice(end);
  const outcome = revision === "CURRENT" ? "PROOF_SEALED" : "COMPLETED";
  entry = entry.replace(`  writeFileSync(path.join(out, "summary.json"), JSON.stringify({ outcome: "${outcome}",`,
    `  spending.finish();\n  const spendingJournalHash = readSpendLedger(ledgerPath).hash;\n  writeFileSync(path.join(out, "summary.json"), JSON.stringify({ spendingJournalHash, outcome: "${outcome}",`);
  const entryFile = revision === "CURRENT" ? "entry.mts" : "entry.ts";
  const originalCopy = `cp ../wf/.github/validation/factory-live/${entryFile} .factory-live/${entryFile}`;
  const copy = `cp ../wf/.github/validation/factory-live/${revision === "CURRENT" ? "{entry.mts,spend-stop.ts}" : "{entry,spend-stop}.ts"} .factory-live/; cp ../wf/.github/validation/factory-live/allocations.json .factory-live/allocations.json`;
  const workflow = input.workflow.replaceAll(originalCopy, copy).replaceAll(
    `sha256sum .factory-live/${entryFile} | tee`,
    `sha256sum .factory-live/${entryFile} .factory-live/spend-stop.ts .factory-live/allocations.json | tee`);
  return { entry, workflow, allocations: input.allocations, spendStop: input.spendStop };
}
