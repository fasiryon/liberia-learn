// Trusted factory-live entry (CoS, 2026-11-06). Copied into the exact source checkout at .factory-live/entry.mts (CommonJS + async main: tsx compiles source .ts as CJS, so ESM named imports failed) and run
// with that source's tsx. It connects the Atlas-accepted executor (runModelFactory) to completePinned. No new engine,
// no fallback, no human-approval assertion. Writes only under the plan's output directory.
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { createHash } from "node:crypto";
import { initializeSpendLedger, createSpendStoppedCompletion, readSpendLedger } from "./spend-stop";
import path from "path";
import { completePinned, type PinnedProvider } from "@/lib/ai/pinnedCompletion";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";
import { runModelFactory, type ModelComplete } from "@/lib/content-factory/v2/modelExecutors";
import { referenceBlueprint } from "@/lib/content-factory/v4/generation";
import { PRIMARY_MATH_RECIPES } from "@/lib/content-factory/v4/primaryMath/batch";
import { supportLesson } from "@/lib/content-factory/v4/support/lessonAuthor";

type Plan = { sha: string; allocation_id: string | null; request: string; mode: "mock" | "live"; order_id: string; providers: { author: PinnedProvider; evaluate: PinnedProvider; critique: PinnedProvider };
  budget_usd: number; max_calls: number; max_output_tokens: number; out: string; secrets: string[];
  expires_at_utc?: string; check_expiry?: boolean };
const plan = JSON.parse(readFileSync(process.argv[2], "utf8")) as Plan;
const out = plan.out;
// FL-5 defence in depth: the workflow re-checks first; the entry refuses again before any provider call.
const clock = plan.mode === "mock" && process.env.FACTORY_LIVE_TEST_NOW ? Date.parse(process.env.FACTORY_LIVE_TEST_NOW) : Date.now();
if ((plan.mode === "live" || plan.check_expiry) && (!plan.expires_at_utc || clock >= Date.parse(plan.expires_at_utc))) {
  console.error("REFUSED: LIVE-1 authorization expired before the first provider call"); process.exit(6);
}
// FL-4: create only the parent; the run directory itself must not already exist (no overwrite).
mkdirSync(path.dirname(out), { recursive: true });
mkdirSync(out, { recursive: false });
const bytes = (v: unknown) => canonicalizeJson(v) + "\n";

// Names only: which variables this process received. Values are never written.
const names = Object.keys(process.env).sort();
const keyNames = names.filter((n) => /(_API_KEY|_TOKEN|SECRET|PASSWORD)$/.test(n));
writeFileSync(path.join(out, "env-names.json"), JSON.stringify({ names, credentialShapedNames: keyNames,
  expectedProviderKeys: plan.secrets }, null, 1) + "\n");
const unexpected = keyNames.filter((n) => !plan.secrets.includes(n) && n !== "NEXTAUTH_SECRET");
if (unexpected.length) { writeFileSync(path.join(out, "refusal.txt"), `REFUSED: unexpected credential-shaped variables: ${unexpected.join(",")}\n`); process.exit(3); }

const recipe = PRIMARY_MATH_RECIPES.find((r) => r.spec.orderId === plan.order_id);
if (!recipe) { writeFileSync(path.join(out, "refusal.txt"), "REFUSED: order has no sealed blueprint on this source\n"); process.exit(3); }
const blueprint = referenceBlueprint(supportLesson(recipe.spec));

const a = plan.providers.author;
// T2 spending stop (5ed3eb57): a per-run journal that reserves each call's worst-case cost BEFORE dispatch, settles the
// actual cost after, and poisons itself on unknown usage. The CoS ledger + one-shot reservation stay the aggregate authority.
const upstream = JSON.parse(readFileSync(path.join(path.dirname(process.argv[2]), "allocations.json"), "utf8"));
const allocation = upstream.allocations.find((row: { id: string }) => row.id === plan.allocation_id);
if (plan.mode === "live" && (
  !upstream.acceptedSourceShas.includes(plan.sha) || !allocation || allocation.status !== "AVAILABLE" ||
  allocation.orderId !== plan.order_id || plan.budget_usd > allocation.usd ||
  upstream.capUsd > 50 || upstream.allocations.reduce((sum: number, row: { usd: number }) => sum + row.usd, 0) > upstream.capUsd
)) { console.error("REFUSED: factory_live_allocation_refused"); process.exit(6); }
const localToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
if (plan.mode === "live" && (localToday < upstream.validFrom || localToday > upstream.validTo)) { console.error("REFUSED: outside the live authorization window"); process.exit(6); }
const requestHash = createHash("sha256").update(canonicalizeJson(plan)).digest("hex");
const requestId = plan.mode === "live" ? String(plan.allocation_id) : "MOCK:" + requestHash;
const ledgerPath = path.join(out, "spending-stop.json");
initializeSpendLedger(ledgerPath, { approvalId: plan.mode === "live" ? `LIVE2:${upstream.validFrom}..${upstream.validTo}` : "MOCK:ONLY",
  capUsd: plan.budget_usd, validOn: localToday, timeZone: "America/New_York",
  allocations: [{ requestId, orderId: plan.order_id, sourceCommit: plan.sha, requestHash, maxUsd: plan.budget_usd }] });
const spending = createSpendStoppedCompletion({ ledgerPath, requestId, orderId: plan.order_id, sourceCommit: plan.sha, requestHash, complete: completePinned });
const complete: ModelComplete = spending.complete;

async function main() {
const started = Date.now();
try {
  const proof = await runModelFactory({ blueprint,
    roleProviders: { CURRICULUM_ARCHITECT: a, LEARNING_SCIENCE_DESIGNER: a, LESSON_AUTHOR: a, ASSESSMENT_DESIGNER: a,
      PROJECT_PRACTICAL_DESIGNER: a, MEDIA_ACCESSIBILITY: a, INDEPENDENT_QUALITY_REVIEWER: plan.providers.evaluate, GOVERNANCE_RELEASE: a },
    critiqueProvider: plan.providers.critique,
    budget: { usd: plan.budget_usd, calls: plan.max_calls, tokens: 200_000, maxOutputTokens: plan.max_output_tokens },
    recordedAt: new Date(started).toISOString(), complete });
  writeFileSync(path.join(out, "proof.json"), bytes(proof));
  writeFileSync(path.join(out, "receipts.json"), bytes(proof.receipts));
  // The proof is sealed on disk BEFORE the journal is finalized, so a poisoned journal never destroys replay evidence.
  spending.finish();
  const journal = readSpendLedger(ledgerPath);
  const actualMicros = Object.values(journal.calls).reduce((n: number, c: any) => n + (c.actualMicros ?? c.reservedMicros), 0);
  const spent = proof.receipts.reduce((s: number, r: any) => s + (r.estimatedCostUSD ?? r.costUsd ?? 0), 0);
  const errors = [...new Set((proof.result?.events ?? []).map((e: any) => e.error).filter(Boolean))];
  writeFileSync(path.join(out, "summary.json"), JSON.stringify({ outcome: "PROOF_SEALED", factoryStatus: proof.result?.status ?? null,
    errors, proofHash: proof.proofHash, spendingJournalHash: journal.hash, actualSpendUsd: actualMicros / 1_000_000, mode: plan.mode, calls: proof.receipts.length,
    estimatedSpendUsd: spent, wallMs: Date.now() - started,
    label: plan.mode === "live" ? "AI-generated · AI-evaluated · DEMO ONLY (not human-approved)" : "MOCK TRANSPORT - not AI output" }, null, 1) + "\n");
} catch (error) {
  const message = error instanceof Error ? error.message.replace(/(sk-|gsk_|xai-)[A-Za-z0-9_-]+/g, "[redacted]") : "unknown";
  writeFileSync(path.join(out, "summary.json"), JSON.stringify({ outcome: "STOPPED", mode: plan.mode, error: message.slice(0, 500),
    wallMs: Date.now() - started }, null, 1) + "\n");
  process.exit(4);
}
}
main().catch((error) => { console.error("entry failed:", error instanceof Error ? error.message.replace(/(sk-|gsk_|xai-)[A-Za-z0-9_-]+/g, "[redacted]") : "unknown"); process.exit(5); });
