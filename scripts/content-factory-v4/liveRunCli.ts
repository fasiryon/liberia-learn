/**
 * Controlled LIVE factory entry point (owner decisions 2026-12-03, routed by CoS).
 *
 * Owner numbers: author OpenAI, reviewer roles (evaluate/critique) Anthropic only (owner ruling B2, 12-03); $25 maximum
 * per run INCLUDING retries, across BOTH providers in one ledger; $50 maximum total across allocations;
 * fail-closed cost control before any paid call; no extra provider, no cap increase, no unbounded retries.
 *
 * Gates, in order, all before the first model call (each fails closed; nothing here retries):
 *   1. arguments: --live, owner role routing (author=openai, evaluate=critique=anthropic), budget <= 25
 *   2. reviewed-order registry (resolveReviewedOrder: registry pin, release identity, objective binding, academic review)
 *   3. plan-level live eligibility (isPlanLiveEligible: no blocking plan problem, no timed component awaiting D-RET)
 *   4. reviewer independence (assertIndependentRouting, unchanged: GPT author, Claude reviewers)
 *   5. owner allocation (committed allocation file: cap <= $50, order + source commit pinned, window, AVAILABLE)
 *   6. provider key only from a git-ignored, untracked local env file; values never logged, returned in errors or written
 * Then every call goes through the spend-stop ledger (one ledger per allocation, so an allocation pays for ONE run).
 * Output is AI_DRAFT_ONLY evidence on disk. Nothing here imports a database client or publishes anything.
 */
import { execFileSync } from "child_process";
import { academicPanelOutcome, ageAppropriatenessOutcome, checkAnswerProtection } from "@/lib/content-factory/v2/admissionEvidence";
import { S2_CHECKER, S5_CHECKER, checkBlindAnswerVerification, checkProtectedOutputContainment, checkProtectedResourceIsolation,
  finalizeRunAdmission, notRunOutcome } from "@/lib/content-factory/v2/safetyEnforcers";
import { assertTechnicalAcceptance } from "@/lib/content-factory/v2/technicalAcceptance";
import { canonicalPilotBalancePath, claimPilotBudget, settlePilotClaim } from "@/lib/content-factory/v2/pilotBalance";
import { generationDiagnostics } from "@/lib/content-factory/v2/generationDiagnostics";
import { completenessCallback, packageCompletenessStage } from "@/lib/content-factory/v2/resourceCompleteness";
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from "fs";
import path from "path";
import { z } from "zod";
import { completePinned, LESSON_MAX_OUTPUT_TOKENS, PINNED_MODELS, type PinnedNetwork, type PinnedProvider } from "@/lib/ai/pinnedCompletion";
import type { RouterOptions, RouterResult } from "@/lib/ai/routedCompletion";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";
import { runModelFactory, responseHash, type ModelComplete } from "@/lib/content-factory/v2/modelExecutors";
import { assertCallsWithinCeiling, HARD_CALL_CEILING, loadOrderRules } from "@/lib/content-factory/v2/orderRules";
import { assertIndependentRouting } from "@/lib/content-factory/v2/independentReview";
import { resolveReviewedOrder, type ReviewedOrderRegistry } from "@/lib/content-factory/v2/reviewedOrders";
import { blockingPlanProblems, isPlanLiveEligible, validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { acquireSpendOwnership, createSpendStoppedCompletion, DEFAULT_CALL_TIMEOUT_MS, initializeSpendLedger, MAX_CALL_TIMEOUT_MS, readSpendLedger, releaseSpendOwnership } from "@/lib/content-factory/v2/spendStop";

/** Owner 12-03 (B2): the only provider per role a live run may call. Changing this is an owner decision. */
export const LIVE_ROLE_PROVIDERS = { author: "openai", evaluate: "anthropic", critique: "anthropic" } as const satisfies Record<"author" | "evaluate" | "critique", PinnedProvider>;
export const LIVE_ALLOWED_PROVIDERS: readonly PinnedProvider[] = [...new Set(Object.values(LIVE_ROLE_PROVIDERS))];
export const LIVE_MAX_RUN_USD = 25;
export const LIVE_MAX_TOTAL_USD = 50;
export const LIVE_ALLOCATIONS_SCHEMA_VERSION = "factory-live-allocations/1.0.0" as const;
export const LIVE_ALLOCATIONS_PATH = "curriculum/factory-orders/live-allocations.json";
/**
 * Atlas A11 (12-13): the ONLY recipients a live run may contact, pinned in code. Exact HTTPS URL (origin + path), no
 * query, no redirect. Ambient SDK routing variables are refused outright rather than silently overridden.
 */
export const LIVE_DESTINATIONS = {
  openai: { baseURL: "https://api.openai.com/v1", url: "https://api.openai.com/v1/chat/completions" },
  anthropic: { baseURL: "https://api.anthropic.com", url: "https://api.anthropic.com/v1/messages" },
} as const satisfies Partial<Record<PinnedProvider, { baseURL: string; url: string }>>;
export const AMBIENT_ROUTING_VARIABLES = ["OPENAI_BASE_URL", "ANTHROPIC_BASE_URL", "OPENAI_API_BASE", "ANTHROPIC_API_URL"] as const;
export function assertNoAmbientRouting(env: Record<string, string | undefined>): void {
  for (const name of AMBIENT_ROUTING_VARIABLES) if (env[name] !== undefined && env[name] !== "") throw new Error(`factory_live_ambient_routing_refused:${name}`);
}
type FetchLike = PinnedNetwork["fetch"];
/** The guarded network for one provider: refuses any URL but its pinned destination and turns redirects into errors. */
export function liveNetwork(provider: PinnedProvider, inner: FetchLike = (input, init) => fetch(input, init)): PinnedNetwork {
  const destination = (LIVE_DESTINATIONS as Record<string, { baseURL: string; url: string } | undefined>)[provider];
  if (!destination) throw new Error(`factory_live_destination_unregistered:${provider}`);
  return { baseURL: destination.baseURL, fetch: async (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let url: URL;
    try { url = new URL(href); } catch { throw new Error(`factory_live_destination_refused:${provider}:unparseable`); }
    if (url.protocol !== "https:" || url.search || url.hash || url.username || url.password || `${url.origin}${url.pathname}` !== destination.url)
      throw new Error(`factory_live_destination_refused:${provider}:${url.origin}${url.pathname}`);
    if (init?.method && init.method.toUpperCase() !== "POST") throw new Error(`factory_live_destination_refused:${provider}:method`);
    return inner(destination.url, { ...init, redirect: "error" });
  } };
}

/**
 * Atlas A10 (12-13): the allocation file is committed AFTER the approved source commit S, so HEAD cannot equal S. The
 * allocation's sourceCommit must be HEAD itself, or HEAD's ONLY parent with the allocation file as the ONLY changed path
 * (strict evidence-only ancestry). Any further commit (code, a second allocation edit, a merge) is refused.
 */
export type ExecutionAncestry = { parentsOf: (commit: string) => string[]; changedPaths: (from: string, to: string) => string[] };
export const gitExecutionAncestry: ExecutionAncestry = {
  parentsOf: (commit) => execFileSync("git", ["rev-list", "--parents", "-n", "1", commit], { encoding: "utf8" }).trim().split(/\s+/).slice(1),
  changedPaths: (from, to) => execFileSync("git", ["diff", "--name-only", from, to], { encoding: "utf8" }).split("\n").map((l) => l.trim()).filter(Boolean),
};
export function resolveExecutionPin(head: string, approvedSource: string, ancestry: ExecutionAncestry): string {
  if (approvedSource === head) return head;
  const refuse = (why: string): never => { throw new Error(`factory_live_allocation_refused:execution_pin_${why}`); };
  const parents = ancestry.parentsOf(head);
  if (parents.length !== 1) refuse("head_not_single_parent");
  if (parents[0] !== approvedSource) refuse("not_direct_child_of_approved_source");
  const changed = ancestry.changedPaths(approvedSource, head);
  if (changed.length !== 1 || changed[0] !== LIVE_ALLOCATIONS_PATH) refuse("changes_beyond_allocation");
  return approvedSource;
}

/** Ledgers live outside the per-run output directory so a second run cannot re-claim a used allocation. */
export const LIVE_LEDGER_DIR = "artifacts/factory-live/ledgers";
/** CoS 12-03: until G0 (factory package -> governed release admission) exists, no live output can reach a learner. */
export const LIVE_DELIVERABILITY = "AI_DRAFT_ONLY_UNDELIVERABLE_UNTIL_G0" as const;

const provider = z.enum(["anthropic", "openai", "grok"]);
const liveOptions = z.strictObject({ mode: z.literal("LIVE"), order: z.string().regex(/^GO-[A-Z0-9-]+$/), allocation: z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/),
  author: provider, evaluate: provider, critique: provider, usd: z.number().positive().max(LIVE_MAX_RUN_USD),
  maxOutputTokens: z.number().int().min(1).max(8000), maxCalls: z.number().int().min(1).max(HARD_CALL_CEILING),
  callTimeoutMs: z.number().int().min(DEFAULT_CALL_TIMEOUT_MS).max(MAX_CALL_TIMEOUT_MS), envFile: z.string().min(1), out: z.string().min(1),
  /** Owner 12-25: the lesson step only, with this many tries. Must match an allocation scoped LESSON_PRACTICE. */
  lessonPractice: z.number().int().min(2).max(5).optional(),
  /** A full run: how many tries the lesson step gets. Never together with practice. */
  lessonAttempts: z.number().int().min(2).max(5).optional() });
export type LiveOptions = z.infer<typeof liveOptions>;

const FLAGS = ["--order", "--allocation", "--budget-usd", "--providers", "--max-output-tokens", "--max-calls", "--call-timeout-ms", "--env-file", "--out", "--lesson-practice", "--lesson-attempts"];

export function parseLiveArguments(args: string[]): LiveOptions {
  if (args[0] !== "--live") throw new Error("factory_live_flag_required");
  const values = new Map<string, string>();
  for (let index = 1; index < args.length; index += 2) {
    const key = args[index], value = args[index + 1];
    if (!FLAGS.includes(key) || !value || values.has(key)) throw new Error("factory_cli_argument_invalid");
    values.set(key, value);
  }
  for (const required of ["--order", "--allocation", "--budget-usd", "--env-file", "--out"]) if (!values.has(required)) throw new Error(`factory_live_argument_missing:${required}`);
  const pairs = (values.get("--providers") ?? "author=openai,evaluate=anthropic,critique=anthropic").split(",").map((pair) => pair.split("="));
  if (pairs.length !== 3 || pairs.some((pair) => pair.length !== 2) || new Set(pairs.map((pair) => pair[0])).size !== 3 ||
    pairs.some((pair) => !["author", "evaluate", "critique"].includes(pair[0]))) throw new Error("factory_cli_providers_invalid");
  const routes = Object.fromEntries(pairs) as Record<"author" | "evaluate" | "critique", string>;
  for (const role of ["author", "evaluate", "critique"] as const) if (routes[role] !== LIVE_ROLE_PROVIDERS[role]) throw new Error(`factory_live_provider_not_allowed:${role}=${routes[role]}`);
  if (values.has("--lesson-practice") && values.has("--lesson-attempts")) throw new Error("factory_cli_argument_invalid");
  return liveOptions.parse({ mode: "LIVE", order: values.get("--order"), allocation: values.get("--allocation"), ...routes,
    usd: Number(values.get("--budget-usd")), maxOutputTokens: Number(values.get("--max-output-tokens") ?? 8000),
    maxCalls: Number(values.get("--max-calls") ?? 30),
    // T2 ruling 2026-12-22 #2: 30 s unless this order pins its own deadline, never above 90 s. The value is part of requestHash.
    callTimeoutMs: Number(values.get("--call-timeout-ms") ?? DEFAULT_CALL_TIMEOUT_MS), envFile: values.get("--env-file"), out: values.get("--out"),
    ...(values.has("--lesson-practice") ? { lessonPractice: Number(values.get("--lesson-practice")) } : {}),
    ...(values.has("--lesson-attempts") ? { lessonAttempts: Number(values.get("--lesson-attempts")) } : {}) });
}

/** The factory's own independence rule, unchanged: a reviewer must not share the author's model family. */
export function assertLiveRouting(options: LiveOptions): void {
  assertIndependentRouting([options.author], [options.evaluate, options.critique]);
}

const allocationFile = z.strictObject({ schemaVersion: z.literal(LIVE_ALLOCATIONS_SCHEMA_VERSION), approvalId: z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/),
  capUsd: z.number().positive(), validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), validTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  allocations: z.array(z.strictObject({ id: z.string(), orderId: z.string(), sourceCommit: z.string().regex(/^[a-f0-9]{40}$/), usd: z.number().positive(),
    scope: z.literal("LESSON_PRACTICE").optional(), status: z.enum(["AVAILABLE", "CLAIMED", "COMPLETED", "STOPPED"]) })) });
export type LiveAllocationFile = z.infer<typeof allocationFile>;

export function checkLiveAllocation(file: unknown, input: { orderId: string; allocationId: string; budgetUsd: number; sourceCommit: string; today: string; lessonPractice?: number }) {
  const refuse = (why: string): never => { throw new Error(`factory_live_allocation_refused:${why}`); };
  const parsed = allocationFile.safeParse(file);
  if (!parsed.success) return refuse("file_invalid");
  const f = parsed.data;
  if (f.capUsd > LIVE_MAX_TOTAL_USD) refuse("cap_over_owner_total");
  if (f.allocations.reduce((sum, row) => sum + row.usd, 0) > f.capUsd) refuse("allocations_over_cap");
  if (input.today < f.validFrom || input.today > f.validTo) refuse("outside_window");
  const rows = f.allocations.filter((row) => row.id === input.allocationId);
  if (rows.length !== 1) refuse("allocation_unknown");
  const row = rows[0];
  if (row.status !== "AVAILABLE") refuse("allocation_not_available");
  if (row.orderId !== input.orderId) refuse("order_mismatch");
  if (row.sourceCommit !== input.sourceCommit) refuse("source_commit_mismatch");
  // A practice allocation pays for the lesson step only, and a full run is never bought by one (or the reverse).
  if ((row.scope === "LESSON_PRACTICE") !== (input.lessonPractice !== undefined)) refuse("scope_mismatch");
  if (row.usd > LIVE_MAX_RUN_USD || input.budgetUsd > row.usd) refuse("budget_over_allocation");
  return { ...row, approvalId: f.approvalId };
}

/** Checked in the repository that holds the file (the owner keeps it in the main checkout, outside task worktrees). */
const gitIgnoredUntracked = (file: string): boolean => {
  const cwd = path.dirname(path.resolve(file)), name = path.basename(file);
  try { execFileSync("git", ["-C", cwd, "check-ignore", "-q", "--no-index", name], { stdio: "ignore" }); } catch { return false; }
  try { execFileSync("git", ["-C", cwd, "ls-files", "--error-unmatch", name], { stdio: "ignore" }); return false; } catch { return true; }
};

/** True only when Git ignores everything a run would save in `dir`, and tracks nothing there: the repository is public. */
export function savedOutsideGit(dir: string): boolean {
  const rel = path.relative(process.cwd(), path.resolve(dir)).split(path.sep).join("/");
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  try {
    execFileSync("git", ["check-ignore", "-q", "--no-index", "--", `${rel}/lesson.json`], { stdio: "ignore" });
    return execFileSync("git", ["ls-files", "--", rel], { encoding: "utf8" }).trim() === "";
  } catch { return false; }
}

/** Reads ONLY the routed providers' keys. Errors name the provider, never a value. */
export function loadProviderKeys(file: string, providers: readonly PinnedProvider[], deps: { isIgnoredUntracked?: (file: string) => boolean } = {}): Record<string, string> {
  if (!(deps.isIgnoredUntracked ?? gitIgnoredUntracked)(file)) throw new Error("factory_live_env_file_not_ignored");
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { throw new Error("factory_live_env_file_unreadable"); }
  const entries = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) entries.set(match[1], match[2].replace(/^(['"])(.*)\1$/, "$2"));
  }
  const keys: Record<string, string> = {};
  for (const selected of new Set(providers)) {
    const name = PINNED_MODELS[selected].key, value = entries.get(name);
    if (!value) throw new Error(`factory_live_provider_key_missing:${selected}`);
    keys[name] = value;
  }
  return keys;
}

export function assertNoKeyMaterial(files: Record<string, string>, keys: Record<string, string>): void {
  const values = Object.values(keys).filter((value) => value.length >= 8);
  for (const content of Object.values(files)) {
    if (values.some((value) => content.includes(value))) throw new Error("factory_live_key_material_in_evidence");
    if (/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9_-]{20,}|postgres(?:ql)?:\/\/|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(content)) throw new Error("factory_evidence_secret_pattern");
  }
}

type Transport = (options: RouterOptions & { provider: PinnedProvider }, network: undefined, call: { timeoutMs: number }) => Promise<RouterResult>;

const LESSON_PROMPT_KEY = "curriculum.v2.lesson";
/** The only live transport: OpenAI-only, through the spend-stop ledger. Any deviation stops the run. */
export function createLiveCompletion(input: { ledgerPath: string; requestId: string; orderId: string; sourceCommit: string; requestHash: string; transport: Transport; ownerToken?: string; lessonPractice?: boolean; keys?: Record<string, string> }) {
  const spending = createSpendStoppedCompletion({ ledgerPath: input.ledgerPath, requestId: input.requestId, orderId: input.orderId,
    sourceCommit: input.sourceCommit, requestHash: input.requestHash, ownerToken: input.ownerToken, complete: input.transport });
  // Atlas 12-27: once a paid reply cannot be recorded, nothing more is bought. A retry would buy the same text again.
  let recordStop: string | null = null, sent = 0;
  const complete: ModelComplete = async (options) => {
    if (recordStop) throw new Error(recordStop);
    if (!LIVE_ALLOWED_PROVIDERS.includes(options.provider as PinnedProvider)) throw new Error(`factory_live_provider_not_allowed:${String(options.provider)}`);
    // A practice budget buys the lesson prompt only, whatever the rest of the run asks for. Refused before the ledger and the call.
    if (input.lessonPractice && options.aiUsage?.promptKey !== LESSON_PROMPT_KEY) throw new Error(`factory_live_practice_prompt_not_allowed:${String(options.aiUsage?.promptKey)}`);
    const call = `${input.requestId}:${++sent}`;
    const result = await spending.complete(options);
    // Atlas #3: the call is SETTLED in the ledger by now; persist its usage before the run continues (the accepted spending
    // stop is unchanged, so usage lives in a sidecar journal next to the ledger).
    try {
      recordStop = "factory_live_record_failed";
      if (readSpendLedger(input.ledgerPath).calls[call]?.status !== "SETTLED") throw new Error("call_not_settled");
      appendUsageRecord(input.ledgerPath, { call, provider: options.provider, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens,
      estimatedCostUSD: result.estimatedCostUSD });
      // Paid text is kept at once, so a run that stops later still shows what was written. Checked for keys before it touches the disk.
      const reply = { call, promptKey: options.aiUsage?.promptKey ?? null, provider: options.provider, model: result.model, unusable: result.unusable ?? null, content: result.content };
      try { assertNoKeyMaterial({ reply: JSON.stringify(reply) }, input.keys ?? {}); } catch { recordStop = "factory_live_key_material_in_reply"; throw new Error(recordStop); }
      appendLine(replyJournalPath(input.ledgerPath), reply);
      recordStop = null;
    } catch { throw new Error(recordStop!); } // the system's own message could hold a path; the code holds nothing
    return result;
  };
  return Object.assign(complete, { recordStop: () => recordStop, finish: () => { if (recordStop) throw new Error(recordStop); spending.finish(); } });
}

export const usageJournalPath = (ledgerPath: string) => `${ledgerPath}.usage.jsonl`;
/** Holds answers: protected like the lesson itself, and never part of a pupil's files. */
export const replyJournalPath = (ledgerPath: string) => `${ledgerPath}.replies.jsonl`;
function appendLine(file: string, record: unknown) {
  const fd = openSync(file, "a", 0o600);
  const line = Buffer.from(JSON.stringify(record) + "\n", "utf8");
  try { if (writeSync(fd, line) !== line.length) throw new Error("short_write"); fsyncSync(fd); } finally { closeSync(fd); }
}
/** The first copy of the answers goes here, so the folder gets the same check as the output, and old journals are never added to. */
export function assertJournalsReady(ledgerPath: string, repoRoot: string): void {
  if (checkProtectedOutputContainment(path.dirname(ledgerPath), repoRoot).status !== "PASS") throw new Error("factory_live_journal_not_protected");
  if ([usageJournalPath(ledgerPath), replyJournalPath(ledgerPath)].some((file) => existsSync(file))) throw new Error("factory_live_journal_exists");
}
type UsageRecord = { call?: string; provider: string; model: string; inputTokens: number; outputTokens: number; estimatedCostUSD: number };
const appendUsageRecord = (ledgerPath: string, record: UsageRecord) => appendLine(usageJournalPath(ledgerPath), record);
export function readUsageJournal(ledgerPath: string): UsageRecord[] {
  if (!existsSync(usageJournalPath(ledgerPath))) return [];
  return readFileSync(usageJournalPath(ledgerPath), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as UsageRecord);
}

export type LiveInjected = { repositoryCommit: string; allocations: unknown; today: string; registry?: ReviewedOrderRegistry; pinnedFilesRoot?: string;
  loadKeys?: (file: string, providers: readonly PinnedProvider[]) => Record<string, string>; transport?: Transport;
  /** Atlas #4: the canonical cumulative $50 pilot balance. runLiveCli always passes canonicalPilotBalancePath(). */
  pilotBalanceFile?: string;
  /** Atlas #1: paths changed since the Atlas-reviewed commit (default: git; refuses a non-ancestor). */
  changedPathsSince?: (base: string) => string[];
  /** Atlas A10: strict evidence-only ancestry between the approved source commit and HEAD (default: git). */
  executionAncestry?: ExecutionAncestry };

/** Gates 2-6. Returns the authorization context; makes no model call. */
export async function authorizeLiveRun(options: LiveOptions, injected: LiveInjected) {
  const resolved = resolveReviewedOrder(options.order, { repositoryCommit: injected.repositoryCommit, registry: injected.registry, pinnedFilesRoot: injected.pinnedFilesRoot });
  const plan = validatePackagePlan(resolved.blueprint);
  if (!isPlanLiveEligible(plan)) throw new Error(`factory_live_plan_not_eligible:blocking=${blockingPlanProblems(plan).length}`);
  // Atlas #1: exact, bound Atlas technical acceptance of this code, before allocation, budget claim or keys.
  assertTechnicalAcceptance(resolved.entry.review.technical, { repositoryCommit: injected.repositoryCommit, cwd: injected.pinnedFilesRoot, changedPathsSince: injected.changedPathsSince });
  assertLiveRouting(options);
  // Owner D3 / rule 5: --max-calls above the loaded order's ceiling (general 30; AR1 rules 39) is refused here, after the
  // technical gate and before any allocation, ledger or key.
  assertCallsWithinCeiling(options.maxCalls, resolved.blueprint, loadOrderRules(resolved.blueprint, injected.pinnedFilesRoot ?? "."));
  // Atlas A10: compare the allocation with the approved execution pin, never with a HEAD the allocation commit itself moved.
  const parsedRows = (injected.allocations as { allocations?: { id?: unknown; sourceCommit?: unknown }[] } | null)?.allocations;
  const named = Array.isArray(parsedRows) ? parsedRows.filter((row) => row?.id === options.allocation) : [];
  const approvedSource = named.length === 1 && typeof named[0].sourceCommit === "string" && /^[a-f0-9]{40}$/.test(named[0].sourceCommit) ? named[0].sourceCommit : injected.repositoryCommit;
  const executionPin = resolveExecutionPin(injected.repositoryCommit, approvedSource, injected.executionAncestry ?? gitExecutionAncestry);
  const allocation = checkLiveAllocation(injected.allocations, { orderId: options.order, allocationId: options.allocation, budgetUsd: options.usd,
    sourceCommit: executionPin, today: injected.today, lessonPractice: options.lessonPractice });
  // Atlas #4: claim against the cumulative pilot balance BEFORE any key is read; a failure before any provider call
  // settles the claim at $0 (never silently released, never left counting a phantom spend).
  if (injected.pilotBalanceFile) claimPilotBudget(injected.pilotBalanceFile, { allocationId: allocation.id, approvalId: allocation.approvalId,
    orderId: options.order, sourceCommit: injected.repositoryCommit, maxUsd: options.usd, scope: options.lessonPractice ? "LESSON_PRACTICE" : "FULL_PACKAGE" });
  let keys: Record<string, string>;
  try {
    keys = (injected.loadKeys ?? loadProviderKeys)(options.envFile, [options.author, options.evaluate, options.critique]);
  } catch (error) {
    if (injected.pilotBalanceFile) settlePilotClaim(injected.pilotBalanceFile, allocation.id, { status: "SETTLED", actualUsd: 0 });
    throw error;
  }
  return { resolved, plan, allocation, keys };
}

const bytes = (value: unknown) => canonicalizeJson(value) + "\n";
const nyDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/**
 * Atlas #3: usage evidence from the spend ledger, which records each call at settlement, so it survives a partial failure.
 * Unknown usage (an UNKNOWN or unsettled call) is reported as incomplete with null per-call tokens, never as 0.
 */
export function summarizeLedgerUsage(ledger: ReturnType<typeof readSpendLedger>, usage: readonly UsageRecord[]) {
  const all = Object.values(ledger.calls);
  const calls = all.map((call) => ({ provider: call.provider, model: call.model, status: call.status,
    reservedUsd: call.reservedMicros / 1e6, actualUsd: call.actualMicros === null ? null : call.actualMicros / 1e6 }));
  const settled = all.filter((c) => c.status === "SETTLED").length;
  const spentMicros = all.reduce((n, call) => n + (call.actualMicros ?? call.reservedMicros), 0);
  return { calls, usage: [...usage], spentMicros, spentUsd: spentMicros / 1e6,
    tokens: { input: usage.reduce((n, u) => n + u.inputTokens, 0), output: usage.reduce((n, u) => n + u.outputTokens, 0),
      // Complete only when every call settled, the ledger is not poisoned and the journal holds exactly one record per settlement.
      complete: settled === all.length && usage.length === settled && ledger.state !== "POISONED",
      unknownCalls: all.length - Math.min(usage.length, settled) } };
}

/** Full live run. Refuses unless every gate passes; writes AI_DRAFT_ONLY evidence; never publishes. */
export async function runLiveCli(args: string[]) {
  const options = parseLiveArguments(args);
  assertNoAmbientRouting(process.env); // Atlas A11: before any allocation, ledger, key or call
  const repositoryCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim()) throw new Error("factory_live_worktree_dirty");
  if (existsSync(options.out)) throw new Error("factory_output_directory_exists");
  // S3: refused BEFORE any allocation, ledger or paid call when the output would leave the protected environment.
  const containment = checkProtectedOutputContainment(options.out, process.cwd());
  if (containment.status !== "PASS") throw new Error(`factory_output_not_protected:${containment.findings.join(",")}`);
  // The lesson, its protected questions and answers, and the ledger must not be one "git add" away from the public repository.
  if (![options.out, LIVE_LEDGER_DIR].every(savedOutsideGit)) throw new Error("factory_output_not_git_ignored");
  if (!existsSync(LIVE_ALLOCATIONS_PATH)) throw new Error("factory_live_allocation_refused:file_missing");
  const today = nyDay();
  const pilotBalanceFile = canonicalPilotBalancePath();
  const auth = await authorizeLiveRun(options, { repositoryCommit, allocations: JSON.parse(readFileSync(LIVE_ALLOCATIONS_PATH, "utf8")), today, pilotBalanceFile });
  const { envFile: _envFile, ...requestBody } = options;
  const requestHash = responseHash(canonicalizeJson({ ...requestBody, sourceCommit: repositoryCommit }));
  const ledgerPath = path.join(LIVE_LEDGER_DIR, `${auth.allocation.id}.json`);
  // wx: a second run on the same allocation fails here, before any call (the pilot claim then settles at $0).
  // maxCalls was checked against the order's approved ceiling in authorizeLiveRun; the ledger now enforces that same number.
  let ownerToken: string;
  try { assertJournalsReady(ledgerPath, process.cwd());
    initializeSpendLedger(ledgerPath, { approvalId: auth.allocation.approvalId, capUsd: options.usd, validOn: today, timeZone: "America/New_York", policy: { callTimeoutMs: options.callTimeoutMs },
    allocations: [{ requestId: auth.allocation.id, orderId: options.order, sourceCommit: repositoryCommit, requestHash, maxUsd: options.usd, maxCalls: options.maxCalls }] });
    ownerToken = acquireSpendOwnership(ledgerPath).token;
  } catch (error) { settlePilotClaim(pilotBalanceFile, auth.allocation.id, { status: "SETTLED", actualUsd: 0 }); throw error; }
  const complete = createLiveCompletion({ ledgerPath, lessonPractice: options.lessonPractice !== undefined, requestId: auth.allocation.id, keys: auth.keys, orderId: options.order, sourceCommit: repositoryCommit, requestHash, ownerToken,
    transport: (request, _network, call) => {
      const apiKey = auth.keys[PINNED_MODELS[request.provider].key];
      if (!apiKey) throw new Error(`provider_key_missing:${request.provider}`); // never fall back to an ambient key
      return completePinned(request, liveNetwork(request.provider), { apiKey, timeoutMs: call.timeoutMs });
    } });
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((role) => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? options.evaluate : options.author])) as Parameters<typeof runModelFactory>[0]["roleProviders"];
  let factory: Awaited<ReturnType<typeof runModelFactory>> | null = null, failure: string | null = null;
  try {
    factory = await runModelFactory({ manifestProvenance: "MODEL", refuseIncompleteLesson: true, ...(options.lessonPractice ? { lessonPractice: { attempts: options.lessonPractice } } : {}), ...(options.lessonAttempts ? { lessonAttempts: options.lessonAttempts } : {}), blueprint: auth.resolved.blueprint, context: auth.resolved.context, roleProviders, critiqueProvider: options.critique, complete, orderRulesRoot: ".", // the same root authorizeLiveRun resolved the order and its rules from
      budget: { usd: options.usd, calls: options.maxCalls, tokens: 6_000_000, maxOutputTokens: options.maxOutputTokens, lessonMaxOutputTokens: LESSON_MAX_OUTPUT_TOKENS }, recordedAt: new Date().toISOString() });
    complete.finish();
  } catch (error) {
    failure = error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "factory_live_failed";
  }
  try { releaseSpendOwnership(ledgerPath, ownerToken); } catch { /* the ledger keeps naming this process, which is about to end */ }
  const ledger = readSpendLedger(ledgerPath);
  const usage = summarizeLedgerUsage(ledger, readUsageJournal(ledgerPath)), spentMicros = usage.spentMicros;
  // Atlas #4: settle the cumulative pilot claim. Any unknown usage keeps the FULL reservation counted (UNKNOWN).
  const usageUnknown = ledger.state === "POISONED" || Object.values(ledger.calls).some((call) => call.status !== "SETTLED");
  // A failed settlement must not lose the run evidence: it is recorded in the summary (the claim then keeps counting in full).
  let pilotSettlement: string;
  try { settlePilotClaim(pilotBalanceFile, auth.allocation.id, usageUnknown ? { status: "UNKNOWN" } : { status: "SETTLED", actualUsd: spentMicros / 1e6 }); pilotSettlement = usageUnknown ? "UNKNOWN" : "SETTLED"; }
  catch (error) { pilotSettlement = `FAILED:${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`; }
  const calls = usage.calls;
  const receipts = factory?.receipts ?? [];
  // Owner pipeline stages (Atlas #2): explicit, independently evidenced, version-bound outcomes. packageCheck is its own stage
  // and is never described as answer protection or age appropriateness. Only a literal PASS counts; NOT_RUN/FAIL/REVISE never do.
  const notRun = { status: "NOT_RUN" as const, checker: "", version: "", evidenceHash: null, findings: [] as string[] };
  const answerProtection = factory ? checkAnswerProtection(auth.resolved.blueprint, factory.result.artifacts) : notRun;
  const panel = factory ? academicPanelOutcome(factory.reviewEvidence as never) : notRun;
  const age = factory ? ageAppropriatenessOutcome(factory.reviewEvidence as never) : notRun;
  // Governed order 1.1.0 S2/S3/S5/S6: each a stage; any non-PASS makes the WHOLE run non-admissible.
  const protectedResources = factory ? checkProtectedResourceIsolation(auth.resolved.blueprint, factory.result.artifacts) : notRunOutcome(S2_CHECKER);
  const blindVerification = factory ? checkBlindAnswerVerification({ keyedItemsMin: auth.resolved.blueprint.packageRequirements?.answerValidation?.keyedItemsMin ?? null, artifacts: factory.result.artifacts,
    reviewEvidence: factory.reviewEvidence as never, authorProviders: [options.author], solverProvider: options.evaluate }) : notRunOutcome(S5_CHECKER);
  // C3 (first paid canary): exact, content-free diagnostics and the owner's four outcome states. A factory that RETURNS
  // FAILED (rather than throwing) now also sets `failure`, naming the role and its first validation code.
  const generation = factory ? generationDiagnostics({ status: factory.result.status, events: factory.result.events,
    resources: auth.resolved.blueprint.resources, artifacts: factory.result.artifacts, responsesRetained: factory.transcript.length,
    completeness: completenessCallback(factory.packageCompleteness) }) : null; // C2 -> C3: the proof's ONE package verdict (owner D4)
  failure = failure ?? generation?.failureCode ?? null;
  const stages = {
    GENERATE: factory && factory.result.artifacts.length > 0 ? "PASS" : "FAIL",
    PACKAGE_CHECK: factory ? (factory.packageCheck.status === "PASS" ? "PASS" : "FAIL") : "NOT_RUN",
    ANSWER_PROTECTION_CHECK: answerProtection.status,
    AGE_APPROPRIATENESS_REVIEW: age.status,
    AI_ACADEMIC_REVIEW_PANEL: panel.status,
    LIVE_ELIGIBILITY: factory?.liveEligible ? "PASS" : "FAIL",
    // Gate 2 (CoS 12-15, T2 D4): every C5 check over the package; any REFER or REJECT, or no factory at all, is not PASS.
    PACKAGE_COMPLETENESS: packageCompletenessStage(factory ? factory.packageCompleteness : null),
    SAFETY_S2_PROTECTED_RESOURCES: protectedResources.status,
    SAFETY_S3_OUTPUT_CONTAINMENT: containment.status,
    SAFETY_S5_BLIND_VERIFICATION: blindVerification.status,
  } as const;
  const summary = finalizeRunAdmission({ schemaVersion: "factory-live-summary/1.0.0", mode: "LIVE", authority: "AI_DRAFT_ONLY", publication: "NONE", learnerVisible: false, deliverability: LIVE_DELIVERABILITY,
    order: options.order, allocationId: auth.allocation.id, approvalId: auth.allocation.approvalId, sourceCommit: repositoryCommit, requestHash, failure, stages,
    outcomes: { answerProtection, ageAppropriateness: age, academicPanel: panel,
      safety: { s2ProtectedResources: protectedResources, s3OutputContainment: containment, s5BlindVerification: blindVerification } },
    spend: { capUsd: options.usd, spentUsd: spentMicros / 1e6, remainingUsd: Math.max(0, options.usd * 1e6 - spentMicros) / 1e6, ledgerState: ledger.state,
      allocationStatus: ledger.allocations[auth.allocation.id].status, ledgerHash: ledger.hash, calls },
    tokens: usage.tokens, usage: usage.usage, pilotSettlement,
    models: [...new Set(calls.map((call) => call.model))], outputFingerprint: factory ? factory.proofHash : null,
    // Without a proof, the replies that were paid for are still in replies.jsonl: unchecked text, never a package.
    // A record that could not be written is named first: what is saved is then known to be incomplete.
    partialOutput: complete.recordStop() ? "INCOMPLETE_RECORDS" : factory ? "NONE" : existsSync(replyJournalPath(ledgerPath)) ? "UNCHECKED_REPLIES" : "UNAVAILABLE", generation }, factory);
  const replies = existsSync(replyJournalPath(ledgerPath)) ? readFileSync(replyJournalPath(ledgerPath), "utf8") : null;
  const files: Record<string, string> = { "summary.json": bytes(summary), ...(replies ? { "replies.jsonl": replies } : {}), ...(factory ? { "proof.json": bytes(factory), "receipts.json": bytes(receipts) } : {}) };
  assertNoKeyMaterial(files, auth.keys);
  mkdirSync(options.out, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(options.out, name), content, { flag: "wx" });
  copyFileSync(ledgerPath, path.join(options.out, "spending-stop.json"));
  if (existsSync(usageJournalPath(ledgerPath))) copyFileSync(usageJournalPath(ledgerPath), path.join(options.out, "usage.jsonl"));
  return summary;
}
