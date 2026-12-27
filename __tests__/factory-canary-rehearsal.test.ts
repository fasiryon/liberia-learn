/**
 * ZERO-COST CANARY REHEARSAL (owner 12-13: "record which components are real and which are simulated; no mock provider
 * response may be represented as a successful paid generation"). Runs the ACTUAL scripts/content-factory-v4/liveRunCli.ts
 * runLiveCli, unchanged, against the composed source at HEAD. Exactly three seams are simulated, via test-only module mocks:
 *   SIMULATED-1 provider transport: completePinned returns the hand-written reference package (mockProviders + AR1 reference fixtures); fetch throws.
 *   SIMULATED-2 acceptance records: an injected reviewed-order registry whose AR1 entry claims ACCEPTED academic review and an
 *              ATLAS_PASS bound to HEAD. Both pinned files say "REHEARSAL - SIMULATED - NOT AN ACCEPTANCE". Neither exists.
 *   SIMULATED-3 pilot balance: redirected to a temp file. The REAL canonical balance file must not be created or changed.
 * REAL: argument parsing, S3 containment, dirty-tree check, registry resolution code, plan eligibility, technical-acceptance
 * check, routing independence, allocation check, pilot claim/settle logic, key loading from a git-ignored file (fake values),
 * spend-stop ledger + usage journal, runModelFactory, package check, S1/S4/panel/S2/S5 stages, finalizeRunAdmission (S6),
 * key-material scan, evidence writing.
 * Not a test of content quality. A PASS of any stage here is a PASS on synthetic fixture content, never a generation result.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

type G = { complete?: (req: unknown) => Promise<unknown>; registry?: unknown; root?: string; pilot?: string; calls: number; dbTouches: string[]; lessonBriefed?: boolean; timeouts?: (number | undefined)[] };
const g = ((globalThis as Record<string, unknown>).__REHEARSAL ??= { calls: 0, dbTouches: [] }) as G;

// DB TRAP (Atlas/T2 12-13): the live path must never reach a database. Any property access on the Prisma clients is
// recorded and throws, so a hidden DB dependency fails the run AND shows up in dbTouches (asserted empty at the end).
vi.mock("@/lib/db", () => {
  const trap = (name: string) => new Proxy({}, { get: (_t, prop) => {
    if (prop === "then" || typeof prop === "symbol") return undefined;
    ((globalThis as Record<string, unknown>).__REHEARSAL as G).dbTouches.push(`${name}.${String(prop)}`);
    throw new Error(`rehearsal_db_access_forbidden:${name}.${String(prop)}`);
  } });
  return { prisma: trap("prisma"), rdsPrisma: trap("rdsPrisma"), isRdsDualWriteEnabled: () => false, logRdsDualWriteError: () => undefined };
});

vi.mock("@/lib/ai/pinnedCompletion", async (orig) => {
  const m = await orig<Record<string, unknown>>();
  return { ...m, completePinned: async (req: unknown, _network?: unknown, call?: { timeoutMs?: number }) => {
    const gg = (globalThis as Record<string, unknown>).__REHEARSAL as G;
    gg.calls += 1;
    (gg.timeouts ??= []).push(call?.timeoutMs);
    if (!gg.complete) throw new Error("rehearsal_unrecorded_call");
    return gg.complete(req);
  } };
});
vi.mock("@/lib/content-factory/v2/pilotBalance", async (orig) => {
  const m = await orig<Record<string, unknown>>();
  return { ...m, canonicalPilotBalancePath: () => {
    const p = ((globalThis as Record<string, unknown>).__REHEARSAL as G).pilot;
    if (!p) throw new Error("rehearsal_pilot_path_unset");
    return p;
  } };
});
vi.mock("@/lib/content-factory/v2/reviewedOrders", async (orig) => {
  const m = await orig<{ resolveReviewedOrder: (id: string, input: Record<string, unknown>) => unknown } & Record<string, unknown>>();
  return { ...m, resolveReviewedOrder: (id: string, input: Record<string, unknown>) => {
    const gg = (globalThis as Record<string, unknown>).__REHEARSAL as G;
    return m.resolveReviewedOrder(id, gg.registry ? { ...input, registry: gg.registry, pinnedFilesRoot: gg.root } : input);
  } };
});

import { checkLiveAllocation, runLiveCli, LIVE_ALLOCATIONS_PATH, LIVE_LEDGER_DIR } from "@/scripts/content-factory-v4/liveRunCli";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { initializePilotBalance } from "@/lib/content-factory/v2/pilotBalance";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { ar1ReferenceDocuments } from "./fixtures/factory/reference/ar1ReferenceDocuments";
import { ar1ReferenceLessonCandidate } from "./fixtures/factory/reference/ar1ReferenceLesson";

const ORDER_ID = "GO-G04-MATH-FRACTIONS-OBJ4-T-RET3-AR1";
const ORDER_PATH = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const REGISTRY_PATH = "curriculum/factory-orders/reviewed-orders.json";
const SIM_REVIEW = "artifacts/authoring-drafts/reviews/REHEARSAL-SIMULATED-academic.md";
const SIM_VERDICT = "artifacts/v4-coordination/REHEARSAL-SIMULATED-atlas-verdict.md";
const ENV_FILE = ".env.rehearsal.local";
const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");
const HEAD = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const REAL_PILOT = path.join(path.dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim()),
  "artifacts", "factory-live", "pilot-balance.json");
const realPilotState = () => (existsSync(REAL_PILOT) ? sha(readFileSync(REAL_PILOT)) : "ABSENT");

const tmp = path.join(os.tmpdir(), `ll-canary-rehearsal-${process.pid}-${Date.now()}`);
const created: string[] = [];
const put = (file: string, content: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, content); created.push(file); };
const receipt: Record<string, unknown> = { kind: "ZERO_COST_CANARY_REHEARSAL", notAGenerationResult: true, sourceCommit: HEAD, today: TODAY,
  simulated: ["SIMULATED-1 provider transport (reference fixtures)", "SIMULATED-2 academic ACCEPTED + ATLAS_PASS records", "SIMULATED-3 pilot balance path"],
  runs: {} as Record<string, unknown> };
let pilotBefore = "";

const realOrderBytes = readFileSync(ORDER_PATH, "utf8");
/**
 * T1 12-13: SIMULATED-4 retired. T2 ruled the homework timing (AR1 v10, fb2a7d17), so the simulated runs use the REAL
 * order bytes. The pre-ruling v9 labelling (hw-practice END_OF_LESSON, HOMEWORK window with no `when`) is rebuilt from the
 * real bytes only for R1, which keeps proving that an order with unruled homework is refused at plan eligibility.
 */
const simOrderBytes = realOrderBytes;
const v9OrderBytes = (() => {
  const o = JSON.parse(realOrderBytes);
  delete o.requirements.deliveryWindows.HOMEWORK.when;
  for (const t of o.evidence) if (t.id === "g4-frac-obj4-hw-practice") t.timing = "END_OF_LESSON";
  return JSON.stringify(o, null, 2) + "\n";
})();

function simRegistry(orderBytes: string) {
  const reg = JSON.parse(readFileSync(REGISTRY_PATH, "utf8"));
  const entry = reg.orders.find((o: { orderId: string }) => o.orderId === ORDER_ID);
  entry.orderSha256 = sha(orderBytes);
  entry.review = {
    academic: { status: "ACCEPTED", reviewer: "REHEARSAL-SIMULATED-NOT-A-REVIEWER", reviewedOrderSha256: sha(orderBytes),
      review: { path: SIM_REVIEW, sha256: sha(readFileSync(path.join(tmp, SIM_REVIEW))) } },
    technical: { status: "ATLAS_PASS", reviewedSourceCommit: HEAD, verdict: { path: SIM_VERDICT, sha256: sha(readFileSync(SIM_VERDICT)) } },
  };
  return reg;
}
function useOrder(orderBytes: string) {
  put(path.join(tmp, ORDER_PATH), orderBytes);
  for (const m of JSON.parse(readFileSync(REGISTRY_PATH, "utf8")).orders.find((o: { orderId: string }) => o.orderId === ORDER_ID).materials ?? [])
    put(path.join(tmp, m.path), readFileSync(m.path, "utf8"));
  g.registry = simRegistry(orderBytes); g.root = tmp;
}
function allocations(over: Partial<{ capUsd: number; validTo: string; orderId: string; sourceCommit: string; usd: number; status: string; approvalId: string }> = {}) {
  // The listed approval, so the rehearsal meets its real ceiling. The balance file is the rehearsal's own: nothing is charged.
  put(LIVE_ALLOCATIONS_PATH, JSON.stringify({ schemaVersion: "factory-live-allocations/1.0.0", approvalId: over.approvalId ?? "OWNER-FULL-PACKAGE-20261227",
    capUsd: over.capUsd ?? 25, validFrom: TODAY, validTo: over.validTo ?? TODAY,
    allocations: [{ id: "rehearsal-1", orderId: over.orderId ?? ORDER_ID, sourceCommit: over.sourceCommit ?? HEAD, usd: over.usd ?? 25, status: over.status ?? "AVAILABLE" }] }));
}
let outN = 0;
const args = (budget = "25") => ["--live", "--order", ORDER_ID, "--allocation", "rehearsal-1", "--budget-usd", budget, "--env-file", ENV_FILE,
  "--out", `artifacts/factory-live/rehearsal-${process.pid}-${++outN}`];
async function attempt(name: string, a = args()) {
  const before = g.calls;
  try {
    const summary = await runLiveCli(a) as Record<string, unknown>;
    (receipt.runs as Record<string, unknown>)[name] = { result: "COMPLETED", calls: g.calls - before, summary };
    return { summary, calls: g.calls - before, error: null as string | null };
  } catch (e) {
    const error = (e as Error).message.split("\n")[0];
    (receipt.runs as Record<string, unknown>)[name] = { result: "REFUSED", calls: g.calls - before, error };
    return { summary: null, calls: g.calls - before, error };
  }
}
const ledgerFile = path.join(LIVE_LEDGER_DIR, "rehearsal-1.json");
// The REAL initializer: a paid run also needs the owner to initialize the canonical balance once (pre-provider step).
const resetRun = () => { for (const f of [ledgerFile, `${ledgerFile}.usage.jsonl`, `${ledgerFile}.replies.jsonl`, g.pilot!]) rmSync(f, { force: true }); initializePilotBalance(g.pilot!); };

beforeAll(() => {
  pilotBefore = realPilotState();
  vi.stubGlobal("fetch", () => { throw new Error("rehearsal_network_forbidden"); });
  g.pilot = path.join(tmp, "pilot-balance.json");
  put(path.join(tmp, SIM_REVIEW), "# REHEARSAL - SIMULATED - NOT AN ACCEPTANCE\nNo academic review of any order happened.\n");
  put(SIM_VERDICT, `# REHEARSAL - SIMULATED - NOT AN ACCEPTANCE\nNo Atlas review happened. Bound commit (format only): ${HEAD}\n`);
  put(ENV_FILE, "OPENAI_API_KEY=rehearsal-fake-openai-not-a-key-000000\nANTHROPIC_API_KEY=rehearsal-fake-anthropic-not-a-key-000000\n");
  const blueprint = buildGovernedOrder({ orderPath: ORDER_PATH, repositoryCommit: "0".repeat(40), orderBytes: simOrderBytes }).blueprint;
  const mock = mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: ar1ReferenceLessonCandidate(),
    documents: ar1ReferenceDocuments(blueprint) }); // a paid run refuses an incomplete lesson at once, so the rehearsal needs a complete one
  // OUTBOUND PAYLOAD MANIFEST (owner 12-13: a provider call is an external transfer). Records what each call would send,
  // to whom, and a scan of data classes. Built from the REAL prompts the factory constructs (content after the first author
  // call is fixture-derived, so sizes are indicative; prompt templates and data classes are real).
  const manifest: Record<string, unknown>[] = [];
  receipt.outboundPayloadManifest = manifest;
  g.complete = (req) => {
    const r = req as { provider: string; messages: { role: string; content: string }[]; maxTokens?: number; aiUsage?: { promptKey?: string; promptVersion?: string; promptHash?: string; route?: string } };
    const text = r.messages.map((m) => m.content).join("\n");
    const has = (re: RegExp) => re.test(text);
    if (text.includes('"lessonRequirements":[') && has(/Method D1, worked examples/) && has(/Method D2, guided practice/)) g.lessonBriefed = true;
    manifest.push({ n: manifest.length + 1, recipient: r.provider, route: r.aiUsage?.route ?? null, promptKey: r.aiUsage?.promptKey ?? null,
      promptVersion: r.aiUsage?.promptVersion ?? null, promptTemplateHash: r.aiUsage?.promptHash ?? null, maxOutputTokens: r.maxTokens ?? null,
      bytes: Buffer.byteLength(text, "utf8"), sha256: sha(text), dataClasses: {
        answerKeyOrCorrectAnswer: has(/"(answerKey|correctAnswer|keyedAnswer|answer)"\s*:/i),
        rubricOrModelAnswer: has(/"(rubric|modelAnswer|criteria)"\s*:/i),
        protectedResourceIds: (text.match(/g4-frac-obj4-(answer-key|rubric)/g) ?? []).length,
        emailOrPhone: has(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s-]{8,}\d/),
        emailOrPhoneSamples: [...new Set(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\+?\d[\d\s-]{8,}\d/g) ?? [])].slice(0, 6).map((x) => x.slice(0, 40)),
        secretPattern: has(/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9_-]{20,}|postgres(?:ql)?:\/\/|PRIVATE KEY|rehearsal-fake/),
        learnerOrUserIdentifiers: has(/"(studentId|userId|learnerId|schoolId|email)"\s*:/i) } });
    return mock(req as never);
  };
});
afterAll(() => {
  for (const f of created) rmSync(f, { force: true });
  rmSync(tmp, { recursive: true, force: true });
  // Only this rehearsal's own files: a paid run keeps its lesson and its spending record in the same folders.
  const live = path.dirname(LIVE_LEDGER_DIR);
  const mine = (dir: string, prefix: string) => existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith(prefix)).map((name) => path.join(dir, name)) : [];
  for (const f of [...mine(live, `rehearsal-${process.pid}-`), ...mine(LIVE_LEDGER_DIR, "rehearsal-1.json")]) rmSync(f, { recursive: true, force: true });
  for (const dir of [LIVE_LEDGER_DIR, live]) if (existsSync(dir) && !readdirSync(dir).length) rmdirSync(dir);
  receipt.realPilotBalance = { before: pilotBefore, after: realPilotState() };
  receipt.cleanup = { residual: created.filter((f) => existsSync(f)) };
  if (process.env.REHEARSAL_RECEIPT) writeFileSync(process.env.REHEARSAL_RECEIPT, JSON.stringify(receipt, null, 2) + "\n");
  vi.unstubAllGlobals();
});

describe("zero-cost canary rehearsal on the actual runLiveCli", () => {
  it("R0 REAL inputs: the historical Atlas verdict cannot authorize this later implementation", async () => {
    g.registry = undefined; g.root = undefined; allocations(); resetRun();
    const r = await attempt("R0_real_inputs");
    const { orders } = JSON.parse(readFileSync("curriculum/factory-orders/reviewed-orders.json", "utf8"));
    const paper: string = orders.find((o: { orderId: string }) => o.orderId === ORDER_ID).review.academic.review.path;
    // The review papers are private and not in Git. Without them the order is refused even earlier.
    if (!existsSync(paper)) expect(r.error).toBe(`reviewed_order_refused:review_evidence_missing:${paper}`);
    // "stale" where the reviewed commit is in this history, "not_ancestor" where it is not. Both refuse this code.
    else expect(r.error).toMatch(/^factory_live_technical_acceptance_(stale:.+|not_ancestor$)/);
    expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
  });
  it("R0b simulated pending technical review still refuses before any ledger or call", async () => {
    useOrder(simOrderBytes);
    const registry = g.registry as ReturnType<typeof simRegistry>;
    registry.orders.find((o: { orderId: string }) => o.orderId === ORDER_ID).review.technical = "PENDING_ATLAS";
    allocations(); resetRun();
    const r = await attempt("R0b_pending_technical_review");
    expect(r.error).toBe("factory_live_technical_acceptance_missing");
    expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
  });
  it("R1 simulated acceptance + pre-ruling v9 homework labelling: refused at plan eligibility (hw-practice has no ruled timing)", async () => {
    useOrder(v9OrderBytes); allocations(); resetRun();
    const r = await attempt("R1_v9_with_simulated_acceptance");
    expect(r.error).toMatch(/^factory_live_plan_not_eligible/);
    expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
  });
  it.each([
    ["R3a allocation over the owner cap", { capUsd: 60, usd: 25 }, /allocation_refused:cap_over_owner_total/],
    ["R3b allocation for another order", { orderId: "GO-G04-OTHER" }, /allocation_refused:order_mismatch/],
    ["R3c allocation pinned to another source commit", { sourceCommit: "f".repeat(40) }, /^factory_live_allocation_refused:execution_pin_(not_direct_child_of_approved_source|head_not_single_parent)$/],
    ["R3d allocation already used", { status: "COMPLETED" }, /allocation_refused:allocation_not_available/],
    ["R3e allocation outside its window", { validTo: "2000-01-01" }, /allocation_refused:outside_window/],
  ])("%s: refused before any key, ledger or call", async (name, over, re) => {
    useOrder(simOrderBytes); allocations(over as never); resetRun();
    const r = await attempt(name);
    expect(r.error).toMatch(re); expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
  });
  it("R3f output outside the protected roots: refused by S3 before anything else", async () => {
    useOrder(simOrderBytes); allocations(); resetRun();
    const a = args(); a[a.length - 1] = "lib/rehearsal-out";
    const r = await attempt("R3f_output_unprotected", a);
    expect(r.error).toMatch(/^factory_output_not_protected/); expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
  });
  it.each(["artifacts/factory-elsewhere/out", "artifacts/factory-live/../factory-elsewhere/out", "FactoryArtifacts/Batch/out"])("R3g output Git would offer to publish (%s): refused before anything else", async (out) => {
    useOrder(simOrderBytes); allocations(); resetRun();
    const a = args(); a[a.length - 1] = out;
    const r = await attempt("R3g_output_not_ignored", a);
    expect(r.error).toBe("factory_output_not_git_ignored"); expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false); expect(existsSync(out)).toBe(false);
  });
  it("R2 full path (SIMULATED transport + acceptance; REAL committed v11 order): every stage runs; zero spend; draft-only", async () => {
    useOrder(simOrderBytes); allocations(); resetRun();
    const r = await attempt("R2_full_path_simulated");
    expect(r.error).toBeNull();
    const s = r.summary as { authority: string; publication: string; learnerVisible: boolean; stages: Record<string, string>;
      spend: { spentUsd: number }; admissibleForInternalAcceptance: boolean; generationEligible: boolean };
    expect(r.calls).toBeGreaterThan(0);
    expect(g.lessonBriefed).toBe(true); // the lesson writer was sent the order's own lesson requirements
    // No deadline given: the ledger keeps 30 s and every request gives up 2 s before it.
    expect(JSON.parse(readFileSync(ledgerFile, "utf8")).callTimeoutMs).toBe(30_000);
    expect(new Set(g.timeouts)).toEqual(new Set([28_000]));
    expect([s.authority, s.publication, s.learnerVisible]).toEqual(["AI_DRAFT_ONLY", "NONE", false]);
    // No money moves: the fixture transport reports synthetic per-call cost figures, which the REAL ledger accounts for.
    expect(s.spend.spentUsd).toBeLessThan(0.01);
    receipt.spendNote = "spentUsd is the REAL ledger's accounting of SIMULATED fixture cost figures; no provider was contacted and no money moved";
    for (const stage of ["GENERATE", "PACKAGE_CHECK", "ANSWER_PROTECTION_CHECK", "AGE_APPROPRIATENESS_REVIEW", "AI_ACADEMIC_REVIEW_PANEL",
      "LIVE_ELIGIBILITY", "PACKAGE_COMPLETENESS", "SAFETY_S2_PROTECTED_RESOURCES", "SAFETY_S3_OUTPUT_CONTAINMENT", "SAFETY_S5_BLIND_VERIFICATION"]) expect(s.stages[stage]).toMatch(/^(PASS|FAIL|REVISE)$/);
  });
  it("R4 one allocation pays for one run: a second run on the used allocation (deliberately reused from R2) is refused before any call", async () => {
    const r = await attempt("R4_second_run_same_allocation");
    expect(r.error).toBe("factory_pilot_allocation_already_claimed"); expect(r.calls).toBe(0);
  });
  it("R4b an approval that is not listed in the code: refused before any ledger or call", async () => {
    useOrder(simOrderBytes); allocations({ approvalId: "REHEARSAL-NOT-AN-APPROVAL" }); resetRun();
    const r = await attempt("R4b_unlisted_approval");
    expect(r.error).toBe("factory_pilot_approval_unknown"); expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
  });
  it("R2b an explicit call deadline reaches the ledger and every request", async () => {
    useOrder(simOrderBytes); allocations(); resetRun(); g.timeouts = [];
    const r = await attempt("R2b_call_deadline_90s", [...args(), "--call-timeout-ms", "90000"]);
    expect(r.error).toBeNull(); expect(r.calls).toBeGreaterThan(0);
    expect(JSON.parse(readFileSync(ledgerFile, "utf8")).callTimeoutMs).toBe(90_000);
    expect(new Set(g.timeouts)).toEqual(new Set([88_000]));
  });
  it("R3g allocation layer alone: a source commit that differs from the execution pin is source_commit_mismatch", () => {
    const file = { schemaVersion: "factory-live-allocations/1.0.0", approvalId: "REHEARSAL-NOT-AN-APPROVAL", capUsd: 25, validFrom: TODAY, validTo: TODAY,
      allocations: [{ id: "rehearsal-1", orderId: ORDER_ID, sourceCommit: "f".repeat(40), usd: 25, status: "AVAILABLE" }] };
    expect(() => checkLiveAllocation(file, { orderId: ORDER_ID, allocationId: "rehearsal-1", budgetUsd: 25, sourceCommit: HEAD, today: TODAY }))
      .toThrow("factory_live_allocation_refused:source_commit_mismatch");
  });
  it("R5 dirty checkout (a tracked file modified): refused before any allocation read, key, ledger or call", async () => {
    useOrder(simOrderBytes); allocations(); resetRun();
    const tracked = "curriculum/factory-orders/reviewed-orders.json", original = readFileSync(tracked);
    try {
      writeFileSync(tracked, Buffer.concat([original, Buffer.from(" ")]));
      const r = await attempt("R5_dirty_checkout");
      expect(r.error).toBe("factory_live_worktree_dirty"); expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
    } finally { writeFileSync(tracked, original); }
    expect(execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { encoding: "utf8" }).trim()).toBe("");
  });
  it("R6 missing allocation file: refused before any key, ledger or call", async () => {
    useOrder(simOrderBytes); resetRun(); rmSync(LIVE_ALLOCATIONS_PATH, { force: true });
    const r = await attempt("R6_missing_allocation");
    expect(r.error).toBeTruthy(); expect(r.error).not.toMatch(/rehearsal_/); expect(r.calls).toBe(0); expect(existsSync(ledgerFile)).toBe(false);
  });
  // Two spend stops exist. (1) The model executor's guard (modelExecutors.ts) sums its own per-call bound and fires first here
  // (factory_budget_exhausted). (2) The spend ledger (spendStop.ts) refuses a call whose worst-case reservation, added to the
  // allocation's settled actuals and open reservations, would pass the allocation; proven separately in factory-spend-allocation-c3.
  // CoS FINDING 12-13 (to Atlas): the two bounds differ. Here the 7 calls guard (1) admitted carry ledger worst-case reservations
  // summing to MORE than the cap, so guard (1) is not a cap on the summed worst case; the hard ceiling on spend is the ledger (2).
  it("R7 spend stop: a $0.13 budget stops the run when the next call's worst case would pass it; nothing exceeds the cap", async () => {
    useOrder(simOrderBytes); allocations({ usd: 0.13 }); resetRun();
    const r = await attempt("R7_spend_stop_thirteen_cents", args("0.13"));
    const failure = r.error ?? String((r.summary as { failure?: unknown } | null)?.failure ?? "");
    expect(failure).toBe("factory_budget_exhausted");
    expect(r.calls).toBeGreaterThan(0); expect(r.calls).toBeLessThan(23); // stopped before the full run (C2/C2b: 23 calls; was 13 before per-resource authoring); the budget follows the 12-22 pins, which cost two thirds of the old ones: a full run now fits in $0.20
    const ledger = JSON.parse(readFileSync(ledgerFile, "utf8")) as { calls: Record<string, { status: string; reservedMicros: number; actualMicros: number | null }>;
      allocations: Record<string, { status: string; maxMicros: number }> };
    const calls = Object.values(ledger.calls);
    const reservedWorstCase = calls.reduce((n, c) => n + c.reservedMicros, 0);
    const used = calls.reduce((n, c) => n + (c.status === "SETTLED" ? (c.actualMicros ?? 0) : c.reservedMicros), 0);
    expect(calls).toHaveLength(r.calls);
    expect(ledger.allocations["rehearsal-1"].maxMicros).toBe(130000);
    expect(used).toBeLessThanOrEqual(130000);
    expect(ledger.allocations["rehearsal-1"].status).not.toBe("COMPLETED");
    expect(ledger.allocations["rehearsal-1"].status).not.toBe("AVAILABLE");
    (receipt as Record<string, unknown>).spendStopEvidence = { capMicros: 130000, dispatchedCalls: r.calls, sumWorstCaseReservedMicros: reservedWorstCase,
      usedMicros: used, ledgerAllocationStatus: ledger.allocations["rehearsal-1"].status, failure, guard: "modelExecutors budget guard fired first; ledger is the hard ceiling",
      finding: "sumWorstCaseReservedMicros may exceed capMicros: executor and ledger bounds differ (CoS to Atlas 12-13)" };
  });
  it("DB trap: no run touched a database", () => expect(g.dbTouches).toEqual([]));
  it("the real pilot balance was never created or changed", () => expect(realPilotState()).toBe(pilotBefore));
});
