// Trusted factory-live entry (CoS, 2026-11-06). Copied into the exact source checkout at .factory-live/entry.mts (ESM: top-level await) and run
// with that source's tsx. It connects the Atlas-accepted executor (runModelFactory) to completePinned. No new engine,
// no fallback, no human-approval assertion. Writes only under the plan's output directory.
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { completePinned, type PinnedProvider } from "@/lib/ai/pinnedCompletion";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";
import { runModelFactory, type ModelComplete } from "@/lib/content-factory/v2/modelExecutors";
import { referenceBlueprint } from "@/lib/content-factory/v4/generation";
import { PRIMARY_MATH_RECIPES } from "@/lib/content-factory/v4/primaryMath/batch";
import { supportLesson } from "@/lib/content-factory/v4/support/lessonAuthor";

type Plan = { mode: "mock" | "live"; order_id: string; providers: { author: PinnedProvider; evaluate: PinnedProvider; critique: PinnedProvider };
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
const complete: ModelComplete = async (request) => {
  const started = Date.now();
  const result = await completePinned(request);
  return { ...result, latencyMs: Date.now() - started };
};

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
  const spent = proof.receipts.reduce((s: number, r: any) => s + (r.estimatedCostUSD ?? r.costUsd ?? 0), 0);
  const errors = [...new Set((proof.result?.events ?? []).map((e: any) => e.error).filter(Boolean))];
  writeFileSync(path.join(out, "summary.json"), JSON.stringify({ outcome: "PROOF_SEALED", factoryStatus: proof.result?.status ?? null,
    errors, proofHash: proof.proofHash, mode: plan.mode, calls: proof.receipts.length,
    estimatedSpendUsd: spent, wallMs: Date.now() - started,
    label: plan.mode === "live" ? "AI-generated · AI-evaluated · DEMO ONLY (not human-approved)" : "MOCK TRANSPORT - not AI output" }, null, 1) + "\n");
} catch (error) {
  const message = error instanceof Error ? error.message.replace(/(sk-|gsk_|xai-)[A-Za-z0-9_-]+/g, "[redacted]") : "unknown";
  writeFileSync(path.join(out, "summary.json"), JSON.stringify({ outcome: "STOPPED", mode: plan.mode, error: message.slice(0, 500),
    wallMs: Date.now() - started }, null, 1) + "\n");
  process.exit(4);
}
