import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { execFileSync } from "child_process";
import path from "path";
import { z } from "zod";
import { PINNED_MODELS, type PinnedProvider } from "@/lib/ai/pinnedCompletion";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";
import { runModelFactory, replayModelProof, responseHash, type ModelComplete, type TranscriptEntry } from "@/lib/content-factory/v2/modelExecutors";
import { assertCallsWithinCeiling, HARD_CALL_CEILING, loadOrderRules } from "@/lib/content-factory/v2/orderRules";
import { assertIndependentRouting, runFactoryReviewPanel } from "@/lib/content-factory/v2/independentReview";
import { digest } from "@/lib/content-factory/v2/blueprint";
import { artifactHash } from "@/lib/content-factory/v2/quality";
import { referenceBlueprint } from "@/lib/content-factory/v4/generation";
import { PRIMARY_MATH_RECIPES } from "@/lib/content-factory/v4/primaryMath/batch";
import { authorPrimaryMath } from "@/lib/content-factory/v4/primaryMath/lessonAuthor";
import { supportLesson } from "@/lib/content-factory/v4/support/lessonAuthor";
import { AI_REVIEW_DIMENSIONS } from "@/lib/curriculum/review/aiEvidenceValidator";
import { buildDefinition, buildForm, buildItems } from "@/__tests__/assessment-v2/fixtures";
import { resolveReviewedOrder, type ReviewedOrderRegistry } from "@/lib/content-factory/v2/reviewedOrders";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { mockProviders } from "@/__tests__/fixtures/factory/mockProviders";
import type { FixtureOptions } from "@/__tests__/fixtures/factory/contractCompletePackage";

const provider = z.enum(["anthropic", "openai", "grok"]);
/** The original recipe order keeps its path; any other order id must resolve through the reviewed-order registry. */
export const MULTIPLICATION_RECIPE_ORDER = "GO-G04-P1-MATH-U1" as const;
const orderId = z.union([z.literal(MULTIPLICATION_RECIPE_ORDER), z.string().regex(/^GO-[A-Z0-9-]+$/)]);
const optionsSchema = z.strictObject({ mode: z.literal("FIXTURE"), order: orderId,
  author: provider, evaluate: provider, critique: provider, usd: z.number().positive().max(25),
  maxOutputTokens: z.number().int().min(1).max(8000), maxCalls: z.number().int().min(1).max(HARD_CALL_CEILING), out: z.string().min(1) });
type Options = z.infer<typeof optionsSchema>;
export const factoryModelRequestSchema = z.strictObject({ schemaVersion: z.literal("factory-model-request/1.0.0"), mode: z.literal("FIXTURE"),
  order: orderId, providers: z.strictObject({ author: provider, evaluate: provider, critique: provider }),
  budget_usd: z.number().positive().max(25), max_output_tokens: z.number().int().min(1).max(8000), max_calls: z.number().int().min(1).max(HARD_CALL_CEILING), out: z.string().min(1) });
const bytes = (value: unknown) => canonicalizeJson(value) + "\n";
const sourcePaths = ["lib/content-factory/v2/modelExecutors.ts", "lib/content-factory/v2/independentReview.ts",
  "lib/content-factory/v2/manager.ts", "lib/curriculum/v2/pipeline.ts", "lib/curriculum/review/aiReviewPrompts.ts",
  "scripts/content-factory-v4/modelProofCli.ts", "lib/content-factory/v4/primaryMath/lessonAuthor.ts"];
const governedSourcePaths = [...sourcePaths, "lib/content-factory/v2/reviewedOrders.ts", "lib/content-factory/v2/governedOrder.ts",
  "lib/content-factory/v2/packageContract.ts", "curriculum/factory-orders/reviewed-orders.json"];

export function parseProofArguments(args: string[]): Options {
  if (args.includes("--live")) throw new Error("factory_live_execution_not_authorized");
  if (args[0] === "--request") {
    if (args.length !== 2) throw new Error("factory_cli_argument_invalid");
    const request = factoryModelRequestSchema.parse(JSON.parse(readFileSync(args[1], "utf8")));
    assertIndependentRouting([request.providers.author], [request.providers.evaluate, request.providers.critique]);
    return optionsSchema.parse({ mode: request.mode, order: request.order, ...request.providers, usd: request.budget_usd,
      maxOutputTokens: request.max_output_tokens, maxCalls: request.max_calls, out: request.out });
  }
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index], value = args[index + 1];
    if (!["--order", "--providers", "--budget-usd", "--max-output-tokens", "--max-calls", "--out"].includes(key) || !value || values.has(key)) throw new Error("factory_cli_argument_invalid");
    values.set(key, value);
  }
  const pairs = (values.get("--providers") ?? "author=anthropic,evaluate=openai,critique=grok").split(",").map(pair => pair.split("="));
  if (pairs.length !== 3 || pairs.some(pair => pair.length !== 2) || new Set(pairs.map(pair => pair[0])).size !== 3 || pairs.some(pair => !["author", "evaluate", "critique"].includes(pair[0]))) throw new Error("factory_cli_providers_invalid");
  const routes = Object.fromEntries(pairs);
  const options = optionsSchema.parse({ mode: "FIXTURE", order: values.get("--order") ?? "GO-G04-P1-MATH-U1", ...routes,
    usd: Number(values.get("--budget-usd") ?? 25), maxOutputTokens: Number(values.get("--max-output-tokens") ?? 8000),
    maxCalls: Number(values.get("--max-calls") ?? 30), out: values.get("--out") ?? "artifacts/factory-model-proof/fixture" });
  assertIndependentRouting([options.author], [options.evaluate, options.critique]);
  return options;
}

function mockResult(selected: PinnedProvider, content: string) {
  const rates = PINNED_MODELS[selected];
  return { content, model: rates.model, tier: "smart" as const, inputTokens: 100, outputTokens: 200,
    estimatedCostUSD: (100 * rates.input + 200 * rates.output) / 1e6, latencyMs: 0 };
}

/** Reuses the accepted author recipe solely as recorded/mock model output; it is never called a live AI result. */
export async function buildFixtureProof(options: Options) {
  if (options.order !== MULTIPLICATION_RECIPE_ORDER) throw new Error("factory_fixture_order_not_recipe:use_buildGovernedFixtureProof");
  const recipe = PRIMARY_MATH_RECIPES.find(recipe => recipe.spec.orderId === options.order);
  if (!recipe) throw new Error("factory_fixture_order_missing");
  const lesson = supportLesson(recipe.spec), candidate = authorPrimaryMath(lesson);
  const blueprint = referenceBlueprint(lesson);
  assertCallsWithinCeiling(options.maxCalls, blueprint, loadOrderRules(blueprint));
  const factory = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint,
    roleProviders: { CURRICULUM_ARCHITECT: options.author, LEARNING_SCIENCE_DESIGNER: options.author, LESSON_AUTHOR: options.author,
      ASSESSMENT_DESIGNER: options.author, PROJECT_PRACTICAL_DESIGNER: options.author, MEDIA_ACCESSIBILITY: options.author,
      INDEPENDENT_QUALITY_REVIEWER: options.evaluate, GOVERNANCE_RELEASE: options.author }, critiqueProvider: options.critique,
    budget: { usd: options.usd, calls: options.maxCalls, tokens: 200_000, maxOutputTokens: options.maxOutputTokens }, recordedAt: "2026-11-05T00:00:00.000Z",
    complete: async request => mockResult(request.provider, request.aiUsage?.promptKey === "curriculum.v2.lesson" ? JSON.stringify(candidate) : '{"resources":[]}') });
  if (factory.result.artifacts.length !== 1) throw new Error("factory_fixture_generation_failed");
  // This contract fixture is deliberately separate from the Grade 4 candidate, whose package lacks keyed assessments.
  const { single, singleSpec } = buildItems();
  const definition = buildDefinition({ grade: 9, title: "SYNTHETIC G9 scoring contract fixture - not accepted curriculum" });
  const form = buildForm(definition, [single]);
  const body = { id: "synthetic-g9-review-contract", version: "1.0.0", payload: { kind: "ASSESSMENT" as const, definition, form, items: [single], specs: [singleSpec] },
    blueprint: { blueprintId: "SYNTHETIC_CONTRACT_ONLY", version: "1.0.0", contentHash: "0".repeat(64) }, role: "ASSESSMENT_DESIGNER" as const,
    author: { kind: "AI" as const, agentId: "mock-author", modelFamily: PINNED_MODELS[options.author].family }, dependencies: [] };
  const artifacts = [{ ...body, contentHash: artifactHash(body) }];
  const transcript: TranscriptEntry[] = [];
  const complete: ModelComplete = async request => {
    const content = request.aiUsage?.promptKey === "factory.v2.answer-key-solver"
      ? JSON.stringify({ responses: [{ itemId: single.itemId, itemVersion: single.version, response: { kind: "SINGLE_SELECT", optionId: "a" } }] })
      : JSON.stringify({ recommendation: "APPROVE", confidence: 90, rationale: "Synthetic contract fixture only",
        dimensions: Object.fromEntries(AI_REVIEW_DIMENSIONS.map(dimension => [dimension, { status: "PASS", severity: "NONE", rationale: "Synthetic fixture evidence", evidenceRefs: [artifacts[0].contentHash] }])) });
    const response = mockResult(request.provider, content);
    transcript.push({ kind: "COMPLETED", request: structuredClone(request), response });
    return response;
  };
  const result = await runFactoryReviewPanel({ artifacts, authors: [options.author], evaluate: options.evaluate, critique: options.critique, complete });
  const evidence = { schemaVersion: "factory-proof-evidence/1.0.0", mode: "FIXTURE" as const, liveModelCalls: 0, liveSpendUsd: 0,
    authorship: "MOCK_TRANSPORT_REUSING_EXISTING_ACCEPTED_RECIPE", options, sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    sourcePins: Object.fromEntries(sourcePaths.map(file => [file, responseHash(readFileSync(file, "utf8"))])), factory,
    reviewContractFixture: { label: "SYNTHETIC_G9_CONTRACT_ONLY_NOT_CANDIDATE_VERIFICATION", artifacts, transcript, result },
    readiness: "HOLD_PACKAGE_ASSESSMENTS_AND_INDEPENDENT_ACCEPTANCE_PENDING" };
  return evidence;
}
type Evidence = Awaited<ReturnType<typeof buildFixtureProof>>;

function filesFor(evidence: Evidence): Record<string, string> {
  const artifact = evidence.factory.result.artifacts.find(artifact => artifact.payload.kind === "LESSON");
  if (!artifact || artifact.payload.kind !== "LESSON") throw new Error("factory_lesson_artifact_missing");
  return { "proof.json": bytes(evidence), "candidate.json": bytes(artifact.payload.candidate), "blueprint.json": bytes(evidence.factory.input.blueprint),
    "receipts.json": bytes(evidence.factory.receipts), "review-contract-fixture.json": bytes(evidence.reviewContractFixture) };
}
function assertNoSecretPatterns(files: Record<string, string>) {
  for (const content of Object.values(files)) if (/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9_-]{20,}|postgres(?:ql)?:\/\/|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(content)) throw new Error("factory_evidence_secret_pattern");
}
export function writeProofDirectory(directory: string, evidence: Evidence) {
  const files = filesFor(evidence);
  assertNoSecretPatterns(files);
  if (existsSync(directory)) throw new Error("factory_output_directory_exists");
  const manifest = { schemaVersion: "factory-proof-files/1.0.0", mode: "FIXTURE", liveModelCalls: 0,
    files: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, responseHash(content)])) };
  mkdirSync(directory, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(directory, name), content, { flag: "wx" });
  writeFileSync(path.join(directory, "manifest.json"), bytes({ ...manifest, manifestHash: digest("factory-proof-files/1", manifest) }), { flag: "wx" });
}

export async function replayProofDirectory(directory: string) {
  const evidence = JSON.parse(readFileSync(path.join(directory, "proof.json"), "utf8")) as Evidence;
  const manifest = JSON.parse(readFileSync(path.join(directory, "manifest.json"), "utf8"));
  const { manifestHash, ...body } = manifest;
  if (digest("factory-proof-files/1", body) !== manifestHash || evidence.mode !== "FIXTURE") throw new Error("factory_replay_manifest_mismatch");
  if (bytes(Object.keys(evidence.sourcePins).sort()) !== bytes([...sourcePaths].sort()) ||
      Object.values(evidence.sourcePins).some(hash => !/^[a-f0-9]{64}$/.test(hash))) throw new Error("factory_replay_source_pin_set_mismatch");
  for (const [file, expected] of Object.entries(evidence.sourcePins)) if (responseHash(readFileSync(file, "utf8")) !== expected) throw new Error("factory_replay_source_mismatch");
  for (const [name, content] of Object.entries(filesFor(evidence))) {
    if (manifest.files[name] !== responseHash(content) || readFileSync(path.join(directory, name), "utf8") !== content) throw new Error("factory_replay_file_mismatch");
  }
  await replayModelProof(evidence.factory);
  let index = 0;
  const fixture = evidence.reviewContractFixture;
  const review = await runFactoryReviewPanel({ artifacts: fixture.artifacts, authors: [evidence.options.author], evaluate: evidence.options.evaluate,
    critique: evidence.options.critique, complete: async request => {
      const recorded = fixture.transcript[index++];
      if (!recorded || recorded.kind !== "COMPLETED" || bytes(recorded.request) !== bytes(request)) throw new Error("factory_replay_review_request_mismatch");
      return structuredClone(recorded.response);
    } });
  if (index !== fixture.transcript.length || bytes(review) !== bytes(fixture.result)) throw new Error("factory_replay_review_output_mismatch");
  return { byteIdentical: true, liveModelCalls: 0, mode: "FIXTURE", factoryStatus: evidence.factory.result.status };
}

/**
 * B3 (owner 2026-11-19): a governed order runs on the SAME runModelFactory path with the SAME mock transport, and only
 * after resolveReviewedOrder accepts it (registry pin, release identity, objective binding, academic review of these
 * bytes, pinned reviewed materials, unchanged package-plan gate). No live call, no spend, no publication.
 */
export async function buildGovernedFixtureProof(options: Options, injected: { registry?: ReviewedOrderRegistry; repositoryCommit?: string; pinnedFilesRoot?: string } = {}) {
  const repositoryCommit = injected.repositoryCommit ?? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const resolved = resolveReviewedOrder(options.order, { repositoryCommit, registry: injected.registry, pinnedFilesRoot: injected.pinnedFilesRoot });
  const { LESSON_CANDIDATE: lessonCandidate, AUTHORED_ITEMS: authored, TEACHER_DOCUMENTS: documents } = resolved.materials;
  if (lessonCandidate === undefined || authored === undefined || documents === undefined) throw new Error("governed_order_reviewed_materials_missing");
  const complete = mockProviders(resolved.blueprint, { lessonCandidate, authored: authored as FixtureOptions["authored"], documents: documents as FixtureOptions["documents"] });
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map(role => [role, role === "INDEPENDENT_QUALITY_REVIEWER" ? options.evaluate : options.author])) as Parameters<typeof runModelFactory>[0]["roleProviders"];
  // Owner D3 / rule 5: the requested calls must fit the loaded order's ceiling (general 30).
  assertCallsWithinCeiling(options.maxCalls, resolved.blueprint, loadOrderRules(resolved.blueprint, injected.pinnedFilesRoot ?? "."));
  const factory = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint: resolved.blueprint, orderRulesRoot: injected.pinnedFilesRoot ?? ".", context: resolved.context, roleProviders, critiqueProvider: options.critique, complete,
    budget: { usd: options.usd, calls: options.maxCalls, tokens: 6_000_000, maxOutputTokens: options.maxOutputTokens }, recordedAt: "2026-11-19T00:00:00.000Z" });
  return { schemaVersion: "factory-proof-evidence/1.0.0", mode: "FIXTURE" as const, liveModelCalls: 0, liveSpendUsd: 0,
    authorship: "MOCK_TRANSPORT_SERVING_REVIEWED_AUTHORED_MATERIALS", options, sourceCommit: repositoryCommit,
    order: { entry: resolved.entry, orderPin: resolved.orderPin, misconceptionDetection: resolved.misconceptionDetection },
    sourcePins: Object.fromEntries(governedSourcePaths.map(file => [file, responseHash(readFileSync(file, "utf8"))])), factory,
    readiness: "HOLD_GAM_D_RET_ATLAS_AND_OWNER_ACCEPTANCE_PENDING" };
}

export async function runProofCli(args: string[]) {
  const options = parseProofArguments(args);
  if (options.order !== MULTIPLICATION_RECIPE_ORDER) {
    const evidence = await buildGovernedFixtureProof(options);
    if (existsSync(options.out)) throw new Error("factory_output_directory_exists");
    const files = { "proof.json": bytes(evidence), "blueprint.json": bytes(evidence.factory.input.blueprint), "receipts.json": bytes(evidence.factory.receipts) };
    assertNoSecretPatterns(files);
    mkdirSync(options.out, { recursive: true });
    for (const [name, content] of Object.entries(files)) writeFileSync(path.join(options.out, name), content, { flag: "wx" });
    await replayModelProof(evidence.factory);
    return { byteIdentical: true, liveModelCalls: 0, mode: "FIXTURE", factoryStatus: evidence.factory.result.status };
  }
  writeProofDirectory(options.out, await buildFixtureProof(options));
  return replayProofDirectory(options.out);
}
