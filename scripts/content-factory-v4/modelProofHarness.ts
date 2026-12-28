import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { z } from "zod";
import { PINNED_MODELS, isPinnedProvider } from "@/lib/ai/pinnedCompletion";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";
import { responseHash, type TranscriptEntry } from "@/lib/content-factory/v2/modelExecutors";
import { assertIndependentRouting } from "@/lib/content-factory/v2/independentReview";
import { buildFixtureProof, parseProofArguments, writeProofDirectory, replayProofDirectory } from "./modelProofCli";

const roles = ["author", "evaluate", "critique", "solve"] as const;
const adapterFiles = ["scripts/content-factory-v4/modelProofHarness.ts", "scripts/content-factory-v4/run-model-proof.cjs", "scripts/content-factory-v4/replay-model-proof.cjs"];
type Evidence = Awaited<ReturnType<typeof buildFixtureProof>>;
function entriesFor(evidence: Evidence): { entry: TranscriptEntry; role: typeof roles[number]; scope: string }[] {
  return [
    ...evidence.factory.transcript.map(entry => ({ entry, role: "author" as const, scope: "GRADE4_CANDIDATE" })),
    ...evidence.reviewContractFixture.transcript.map(entry => ({ entry, role: entry.request.aiUsage?.promptKey === "factory.v2.answer-key-solver" ? "solve" as const
      : entry.request.aiUsage?.promptKey?.includes("adjudicator") ? "critique" as const : "evaluate" as const, scope: "SEPARATE_SYNTHETIC_G9_REVIEW_CONTRACT" })),
  ];
}
const bytes = (value: unknown) => canonicalizeJson(value) + "\n";
const setting = z.strictObject({ mode: z.literal("fixture"), order: z.literal("GO-G04-P1-MATH-U1"), author: z.enum(["anthropic", "openai", "grok"]),
  evaluate: z.enum(["anthropic", "openai", "grok"]), critique: z.enum(["anthropic", "openai", "grok"]),
  usd: z.number().positive().max(25), calls: z.number().int().min(10).max(30), outputTokens: z.number().int().min(256).max(8000), retries: z.number().int().min(0).max(1),
  record: z.string().min(1), out: z.string().min(1), fixtures: z.string().regex(/^__tests__\/fixtures\/factory-model\/[A-Za-z0-9._-]+$/), compareWith: z.string().optional() });

export function parseHarnessArguments(args: string[]) {
  if (args.includes("--live")) throw new Error("factory_live_execution_not_authorized");
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index+1];
    if (!["--order", "--mode", "--pins", "--budget-usd", "--max-calls", "--max-output-tokens", "--max-retries", "--record", "--out", "--fixtures", "--compare-with"].includes(flag) || !value || values.has(flag)) throw new Error("factory_harness_argument_invalid");
    values.set(flag, value);
  }
  const pins = (values.get("--pins") ?? "").split(",").map(pair => pair.split("="));
  if (pins.length !== 4 || new Set(pins.map(pair => pair[0])).size !== 4 || pins.some(pair => pair.length !== 2 || !roles.some(role => role === pair[0]))) throw new Error("factory_harness_pins_invalid");
  const routes = Object.fromEntries(pins.map(([role, pin]) => {
    const colon = pin.indexOf(":"), provider = pin.slice(0, colon), model = pin.slice(colon+1);
    if (colon < 1 || !isPinnedProvider(provider) || model !== PINNED_MODELS[provider].model) throw new Error("factory_harness_model_unregistered");
    return [role, provider];
  }));
  const options = setting.parse({ mode: values.get("--mode"), order: values.get("--order"), author: routes.author, evaluate: routes.evaluate, critique: routes.critique,
    usd: Number(values.get("--budget-usd")), calls: Number(values.get("--max-calls")), outputTokens: Number(values.get("--max-output-tokens")), retries: Number(values.get("--max-retries")),
    record: values.get("--record"), out: values.get("--out"), fixtures: values.get("--fixtures"), ...(values.has("--compare-with") ? { compareWith: values.get("--compare-with") } : {}) });
  if (routes.solve !== options.evaluate) throw new Error("factory_fixture_solver_must_match_evaluator");
  assertIndependentRouting([options.author], [options.evaluate, options.critique]);
  if (path.resolve(options.record) === path.resolve(options.out)) throw new Error("factory_harness_output_collision");
  return { ...options, pins: Object.fromEntries(pins) };
}

/** Thin fixture adapter for the existing CoS F-4 argv/record protocol; no additional generation engine. */
export async function runHarnessFixture(args: string[]) {
  const options = parseHarnessArguments(args);
  if (existsSync(options.record) || existsSync(options.out)) throw new Error("factory_output_directory_exists");
  const fixture = z.strictObject({ schemaVersion: z.literal("factory-model-fixture/1.0.0"), order: z.literal("GO-G04-P1-MATH-U1"),
    expectedCandidateSha256: z.string().regex(/^[a-f0-9]{64}$/), origin: z.literal("EXISTING_RECIPE_MOCK_RESPONSE_NO_LIVE_CALL") }).parse(JSON.parse(readFileSync(path.join(options.fixtures, "fixture.json"), "utf8")));
  const base = parseProofArguments(["--order", options.order, "--providers", `author=${options.author},evaluate=${options.evaluate},critique=${options.critique}`,
    "--budget-usd", String(options.usd), "--max-calls", String(options.calls), "--max-output-tokens", String(options.outputTokens), "--out", options.out]);
  const evidence = await buildFixtureProof(base);
  const artifact = evidence.factory.result.artifacts[0];
  if (artifact?.payload.kind !== "LESSON" || responseHash(bytes(artifact.payload.candidate)) !== fixture.expectedCandidateSha256) throw new Error("factory_fixture_response_pin_mismatch");
  if (options.compareWith) {
    if (!/^curriculum\/factory-v4\/drafts\/[A-Za-z0-9._-]+$/.test(options.compareWith)) throw new Error("factory_comparator_path_invalid");
    const comparator = readFileSync(path.join(options.compareWith, "candidate.json"), "utf8");
    Object.assign(evidence, { comparison: { kind: "STRUCTURAL_FIXTURE_ONLY", comparatorSha256: responseHash(comparator),
      candidateSha256: fixture.expectedCandidateSha256, rubricComparison: "NOT_PERFORMED" } });
  }
  const entries = entriesFor(evidence);
  const attempts = new Map<string, number>();
  const calls = entries.map(({ entry, role, scope }, index) => {
    if (entry.kind !== "COMPLETED") throw new Error("factory_harness_usage_unknown");
    const prompt = entry.request.aiUsage;
    if (!prompt?.promptKey || !prompt.promptVersion || !prompt.promptHash) throw new Error("factory_prompt_provenance_required");
    const attempt = (attempts.get(prompt.promptKey) ?? 0) + 1;
    attempts.set(prompt.promptKey, attempt);
    if (attempt > 1 + options.retries) throw new Error("factory_harness_retry_limit");
    return { seq: index+1, role, scope, provider: entry.request.provider, model: entry.response.model,
      promptKey: prompt.promptKey, promptVersion: prompt.promptVersion, promptHash: prompt.promptHash, attempt,
      inputTokens: entry.response.inputTokens, outputTokens: entry.response.outputTokens, costUsd: entry.response.estimatedCostUSD, latencyMs: entry.response.latencyMs,
      responseFile: `${String(index+1).padStart(4,"0")}.txt`, responseSha256: responseHash(entry.response.content) };
  });
  const totals = { calls: calls.length, costUsd: calls.reduce((sum, call) => sum + call.costUsd, 0), inputTokens: calls.reduce((sum, call) => sum+call.inputTokens,0),
    outputTokens: calls.reduce((sum, call) => sum+call.outputTokens,0), wallMs: 0 };
  if (totals.calls > options.calls || totals.costUsd > options.usd) throw new Error("factory_harness_budget_limit");
  const receipts = { order: options.order, mode: "fixture", pins: options.pins, calls, totals, liveModelCalls: 0, liveSpendUsd: 0,
    solver: { keyed: 0, agreed: 0, status: "NOT_RUN_PACKAGE_ASSESSMENTS_MISSING" }, contractFixtureSolver: evidence.reviewContractFixture.result.solver,
    validators: { factoryStatus: evidence.factory.result.status, packageGatePass: false, candidateSpecificKeyVerification: "NOT_RUN", reviewContractIsSeparate: true },
    adapterSourcePins: Object.fromEntries(adapterFiles.map(file => [file, responseHash(readFileSync(file,"utf8"))])) };
  if (/sk-(?:ant-)?[A-Za-z0-9_-]{20,}|xai-[A-Za-z0-9]{32,}|gsk_[A-Za-z0-9]{32,}|authorization:\s*bearer\s+[A-Za-z0-9._-]{20,}/i.test(bytes(evidence)+bytes(receipts))) throw new Error("factory_evidence_secret_pattern");
  writeProofDirectory(path.join(options.record,"evidence"), evidence);
  mkdirSync(path.join(options.record,"responses"));
  entries.forEach(({ entry }, index) => { if (entry.kind === "COMPLETED") writeFileSync(path.join(options.record,"responses",calls[index].responseFile),entry.response.content,{flag:"wx"}); });
  writeFileSync(path.join(options.record,"receipts.json"),bytes(receipts),{flag:"wx"});
  writeProofDirectory(options.out,evidence);
  return { mode: "fixture", liveModelCalls: 0, calls: totals.calls, factoryStatus: evidence.factory.result.status };
}

export async function replayHarnessFixture(args: string[]) {
  if (args.length !== 4 || args[0] !== "--record" || args[2] !== "--out") throw new Error("factory_harness_replay_arguments_invalid");
  const record = args[1], out = args[3];
  const receipts = JSON.parse(readFileSync(path.join(record,"receipts.json"),"utf8"));
  if (receipts.mode !== "fixture" || bytes(Object.keys(receipts.adapterSourcePins).sort()) !== bytes([...adapterFiles].sort())) throw new Error("factory_harness_record_invalid");
  for (const file of adapterFiles) if (responseHash(readFileSync(file,"utf8")) !== receipts.adapterSourcePins[file]) throw new Error("factory_harness_source_mismatch");
  for (const call of receipts.calls) if (!/^\d{4}\.txt$/.test(call.responseFile) || responseHash(readFileSync(path.join(record,"responses",call.responseFile),"utf8")) !== call.responseSha256) throw new Error("factory_harness_response_mismatch");
  await replayProofDirectory(path.join(record,"evidence"));
  const evidence = JSON.parse(readFileSync(path.join(record,"evidence","proof.json"),"utf8")) as Awaited<ReturnType<typeof buildFixtureProof>>;
  const originals = entriesFor(evidence), attempts = new Map<string,number>();
  if (receipts.calls.length !== originals.length) throw new Error("factory_harness_receipt_mismatch");
  let inputTokens = 0, outputTokens = 0, costUsd = 0;
  originals.forEach(({entry,role,scope},index) => {
    if (entry.kind !== "COMPLETED") throw new Error("factory_harness_receipt_mismatch");
    const call = receipts.calls[index], prompt = entry.request.aiUsage;
    const attempt = (attempts.get(prompt?.promptKey ?? "") ?? 0)+1;
    attempts.set(prompt?.promptKey ?? "",attempt);
    const expected = { seq:index+1,role,scope,provider:entry.request.provider,model:entry.response.model,
      promptKey:prompt?.promptKey,promptVersion:prompt?.promptVersion,promptHash:prompt?.promptHash,attempt,
      inputTokens:entry.response.inputTokens,outputTokens:entry.response.outputTokens,costUsd:entry.response.estimatedCostUSD,
      latencyMs:entry.response.latencyMs,responseFile:`${String(index+1).padStart(4,"0")}.txt`,responseSha256:responseHash(entry.response.content) };
    if (bytes(call) !== bytes(expected) || receipts.pins[role] !== `${entry.request.provider}:${entry.response.model}`) throw new Error("factory_harness_receipt_mismatch");
    inputTokens += entry.response.inputTokens; outputTokens += entry.response.outputTokens; costUsd += entry.response.estimatedCostUSD;
  });
  if (receipts.totals.calls !== originals.length || receipts.totals.inputTokens !== inputTokens || receipts.totals.outputTokens !== outputTokens || receipts.totals.costUsd !== costUsd ||
      receipts.solver?.status !== "NOT_RUN_PACKAGE_ASSESSMENTS_MISSING" || receipts.solver.keyed !== 0 || receipts.solver.agreed !== 0 ||
      bytes(receipts.contractFixtureSolver) !== bytes(evidence.reviewContractFixture.result.solver) || receipts.validators.packageGatePass !== false ||
      receipts.validators.factoryStatus !== evidence.factory.result.status) throw new Error("factory_harness_receipt_mismatch");
  writeProofDirectory(out,evidence);
  return { byteIdentical: true, liveModelCalls: 0, mode: "fixture", factoryStatus: evidence.factory.result.status };
}
