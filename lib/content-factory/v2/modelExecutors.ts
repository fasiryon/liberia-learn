import { MODEL_PROOF_VERSION } from "./modelProofVersion";
import { createHash } from "crypto";
import { z, ZodError } from "zod";
import { buildPrompt, getPrompt } from "@/lib/ai/promptRegistry";
import { authoringContract } from "./authoringContract";
import { closedRetryCode, RETRY_CODE_FAMILY } from "./retryCodes";
import { SealRefusal, sealResourceDraft } from "./seal";
import { callCeiling, HARD_CALL_CEILING, lessonRequirementsOf, loadOrderRules, rulesReceipt, type LoadedOrderRules } from "./orderRules";
import { protectedStrings } from "@/lib/assessment/v2/projection";
import { deriveProtectedDocuments, type ProtectedSectionRecord } from "./protectedDocuments";
import { assemblePackage } from "./packageAssembly";
import { liveEligibleWith } from "./resourceCompleteness";
import type { PackageCompleteness } from "./packageCompleteness";
import type { Provenance } from "./packageManifest";
import { checkLessonCompleteness, checkTeacherGuideCompleteness, lessonFindingCode, lessonRequirementRules } from "./completeness";
import { assembleTeacherGuide, bytesDigest, renderTeacherGuideWithUnits, sectionContract, sectionInputDigest, teacherGuideCheckPhases, teacherGuidePlan, TEACHER_SUPPORT_ID,
  type AssemblyResult, type RetainedUnit, type SectionReceipt, type TeacherGuidePlan } from "./teacherGuide";

/** M1 C2: the per-resource, contract-bearing authoring prompts (archives imported below). */
export const AUTHORING_PROMPT_VERSION = "1.1.0";
/** Attributable failure codes for one resource: never the refused content, only codes and schema paths. */
/** A billed reply whose content must not be read. Its cost is already settled; this refuses only the content. */
class UnusableResponse extends Error {
  readonly code: string;
  constructor(reason: UnusableReply) { super(`factory_reply_unusable:${reason}`); this.code = reason === "truncated" ? "response_truncated_at_output_limit" : `reply_${reason}`; }
}
/** Bounded, content-free code shape. Anything else in a failure is unsafe to route and stops the role. */
export const RETRY_CODE = /^[A-Za-z0-9_:.@#\[\]\-]{1,240}$/;
/** validateArtifact's fixed codes for a LESSON (quality.ts): the only ones besides the closed family a second lesson may be told. */
const LESSON_CODES: ReadonlySet<string> = new Set(["lesson_objective_mismatch", "scene_objective_unknown", "scene_accessibility_missing",
  "offline_fallback_missing", "instructional_fading_missing", "v4_lesson_contract_required", "v4_instruction_standard_mismatch"]);
/** Failure classes that are never retried: spend or settlement uncertain, or the transport refused. */
const STOP_CODE = /^(provider_settlement_unknown|factory_budget_exhausted|factory_provider_call_failed|factory_retry_stopped)(:|$)/;
/**
 * Atlas C2 REVISE (12-14). From the LAST attempt's failure only: every code must be bounded and content-free, and must
 * name exactly one planned unit of this role (`<code>:<unitId>`); then it is routed to that unit only. An unsafe,
 * unassignable or uncertain code stops the role (no dispatch) instead of replaying it. What a routed unit receives is
 * rebuilt from the closed code family (retryCodes.ts, Atlas 12-17 item 4), never the failure text itself.
 */
export function retryPlan(previousFailures: readonly string[], unitIds: readonly string[], governedIds: readonly string[] = []): { stop: string | null; codesFor: Map<string, string[]> } {
  const codesFor = new Map<string, string[]>();
  const governed = new Set([...unitIds, ...governedIds]);
  const last = previousFailures.at(-1);
  if (!last) return { stop: "no_failure_recorded", codesFor };
  for (const code of last.split(";").map(c => c.trim()).filter(Boolean)) {
    if (!RETRY_CODE.test(code)) return { stop: "unsafe_code", codesFor: new Map() };
    if (STOP_CODE.test(code)) return { stop: `uncertain:${code.split(":")[0]}`, codesFor: new Map() };
    const owners = unitIds.filter(id => code.endsWith(`:${id}`));
    if (owners.length !== 1) return { stop: "unassignable", codesFor: new Map() };
    codesFor.set(owners[0], [...(codesFor.get(owners[0]) ?? []), closedRetryCode(code, owners[0], governed)]);
  }
  return { stop: codesFor.size ? null : "no_failure_recorded", codesFor };
}
/**
 * Atlas C2 (12-14): keep keys out of unauthorized dependencies. An author receives only its declared dependencies, and an
 * ASSESSMENT dependency's protected scoring specs reach only the authors that must bind to them (ANSWER_KEY, RUBRIC).
 * Everyone else gets the assessment with `specs` withheld and an explicit marker (never silently missing).
 */
export const KEY_AUTHORIZED_KINDS: ReadonlySet<string> = new Set(["ANSWER_KEY", "RUBRIC"]);
export function authorDependencies<D extends { id: string; payload: unknown }>(resource: { kind: string; dependsOn: readonly string[] }, dependencies: readonly D[]): D[] {
  return dependencies.filter(d => resource.dependsOn.includes(d.id)).map(d0 => {
    // Minimal data per audience (CoS 12-14): no author receives a dependency's formative answer keys; the formative
    // questions themselves stay (authors must see what the lesson practises).
    const stripped = withoutFormativeKeys(d0.payload);
    const d = JSON.stringify(stripped) === JSON.stringify(d0.payload) ? d0 : { ...d0, payload: stripped, projection: SECTION_LESSON_PROJECTION };
    const payload = d.payload as { kind?: string; specs?: unknown } | null;
    if (KEY_AUTHORIZED_KINDS.has(resource.kind) || !payload || payload.kind !== "ASSESSMENT" || !("specs" in payload)) return d;
    const { specs: _withheld, ...visible } = payload;
    return { ...d, payload: { ...visible, specsWithheld: "PROTECTED_NOT_AUTHORIZED_FOR_THIS_RESOURCE" } };
  });
}
/** A derivation code re-scoped to the document that can fix it (`<code>@<detail>:<docId>`), so a retry names that unit;
 * a source-side problem no document can fix keeps its shape and is unassignable (the retry plan stops). */
export function scopeToDocument(code: string, documentIds: readonly string[]): string {
  for (const id of documentIds) {
    if (code.endsWith(`:${id}`)) return code;
    const marker = `:${id}:`;
    const at = code.indexOf(marker);
    if (at >= 0) return `${code.slice(0, at)}@${code.slice(at + marker.length).split(":").join("@")}:${id}`;
  }
  return code;
}
function failureCodes(error: unknown): string[] {
  if (error instanceof UnusableResponse) return [error.code];
  if (error instanceof SealRefusal) return error.codes.slice(0, 12); // bounded: retry briefs have a fixed worst case
  if (error instanceof ZodError) return error.issues.slice(0, 12).map(issue => `schema_${issue.code}@${issue.path.join(".") || "$"}`);
  if (error instanceof SyntaxError) return ["response_not_json"];
  return [`resource_invalid_${(error instanceof Error ? error.message : "unknown").replace(/[^a-z0-9_:.-]/gi, "_").slice(0, 120)}`];
}
// A6 (T1 12-13): every factory prompt is a governed archive, locked in prompt-manifest.lock.json (byte-identical moves).
import "@/lib/ai/prompts/archive/factory.v2.curriculum_architect/1.0.0";
import "@/lib/ai/prompts/archive/factory.v2.curriculum_architect/1.1.0"; // M1 C2 (registered after 1.0.0, so current)
import "@/lib/ai/prompts/archive/factory.v2.learning_science_designer/1.0.0";
import "@/lib/ai/prompts/archive/factory.v2.learning_science_designer/1.1.0"; // M1 C2 (registered after 1.0.0, so current)
import "@/lib/ai/prompts/archive/factory.v2.lesson_author/1.0.0";
import "@/lib/ai/prompts/archive/factory.v2.assessment_designer/1.0.0";
import "@/lib/ai/prompts/archive/factory.v2.assessment_designer/1.1.0"; // M1 C2 (registered after 1.0.0, so current)
import "@/lib/ai/prompts/archive/factory.v2.project_practical_designer/1.0.0";
import "@/lib/ai/prompts/archive/factory.v2.project_practical_designer/1.1.0"; // M1 C2 (registered after 1.0.0, so current)
import "@/lib/ai/prompts/archive/factory.v2.media_accessibility/1.0.0";
import "@/lib/ai/prompts/archive/factory.v2.media_accessibility/1.1.0"; // M1 C2 (registered after 1.0.0, so current)
import "@/lib/ai/prompts/archive/factory.v2.teacher_guide_section/1.0.0"; // M1 C2b: one call per teacher-guide section
import "@/lib/ai/prompts/archive/factory.v2.independent_quality_reviewer/1.0.0";
import "@/lib/ai/prompts/archive/factory.v2.rubric-reviewer/1.0.0"; // superseded, kept registered (imported first, so 1.1.0 stays current)
import { prompt as rubricReviewPrompt } from "@/lib/ai/prompts/archive/factory.v2.rubric-reviewer/1.1.0";
import { LESSON_MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS, PINNED_MODELS, matchesPinnedModel, type PinnedProvider, type PinnedReply, type UnusableReply } from "@/lib/ai/pinnedCompletion";
import type { RouterOptions } from "@/lib/ai/routedCompletion";
import { generateCurriculumLessonV2, type CandidateDraftOutcome } from "@/lib/curriculum/v2/pipeline";
import type { AssemblyOutcome } from "@/lib/curriculum/v2/assemble";
import { V4_REFUSAL_CODES } from "@/lib/curriculum/v2/lessonRules";
import { parseCandidateLessonV2 } from "@/lib/curriculum/v2/parse";
import { withoutNulls } from "@/lib/curriculum/v2/enforcedFormat";
import type { AuthoringContext } from "@/lib/curriculum/v2/authoringContext";
import { ageBandForGrade } from "@/lib/curriculum/v2/authoringContext";
import { factoryValidation } from "../v4/registryValidation";
import { canonicalizeJson } from "@/lib/curriculum/provenance/hash";
import { FACTORY_ROLES, digest, parseBlueprint, type FactoryRole, type UnitBlueprint } from "./blueprint";
import { runFactory } from "./manager";
import { parseResourceDraft } from "./quality";
import { blockingPlanProblems, isLiveEligible, validatePackagePlan } from "./packageContract";
import { runPackageV2, type PackageCheckV2 } from "./packageCheck";
import type { ExecutorInput, FactoryArtifact, FactoryExecutors, FactoryResult, ResourceDraft } from "./types";
import { assertIndependentRouting, runFactoryReviewPanel } from "./independentReview";

export { MODEL_PROOF_VERSION } from "./modelProofVersion";
const LEGACY_PROOF_VERSION = "factory-model-proof/1.0.0";
const initialFields = ["authority", "input", "receipts", "result", "reviewEvidence", "schemaVersion", "transcript"];
const canaryFields = [...initialFields, "liveEligible", "packageCheck", "runId"];
const currentFields = [...canaryFields, "orderRules", "teacherGuides", "packageAssembly", "packageCompleteness"];

function requireFields(body: object, fields: string[]) {
  if (Object.keys(body).length !== fields.length || fields.some(field => !Object.prototype.hasOwnProperty.call(body, field)))
    throw new Error("factory_replay_shape_unknown");
}

// Historical evidence is identified by both shape and the independently retained digest.
// A matching shape alone cannot establish that a newly resealed record existed.
export function inspectArchivedProof(proof: { schemaVersion: string; proofHash: string; result: FactoryResult }) {
  const { proofHash, ...body } = proof;
  if (body.schemaVersion !== LEGACY_PROOF_VERSION) throw new Error("factory_replay_version_unknown");
  if (digest(body.schemaVersion, body) !== proofHash) throw new Error("factory_replay_hash_mismatch");
  const canary = proofHash === "251f48a75c854a401c3c39326f5952303cdcd09846bc0922e2f90265212945fb";
  if (!canary && proofHash !== "25c6e70d1a43609576017864787e6103b692be671542a13efef1e332c963974b")
    throw new Error("factory_replay_unregistered_history");
  requireFields(body, canary ? canaryFields : initialFields);
  return { replayedAs: "LEGACY" as const, liveEligible: false as const, recordedStatus: body.result.status,
    comparison: "ARCHIVE_ONLY" as const, shape: canary ? "CANARY_1" : "RECORDED_FIXTURE" };
}
const providers = z.enum(["anthropic", "openai", "grok"]);
const routingSchema = z.record(z.enum(FACTORY_ROLES), providers);
const budgetSchema = z.strictObject({ usd: z.number().positive().max(25), tokens: z.number().int().positive(),
  calls: z.number().int().min(1).max(HARD_CALL_CEILING), maxOutputTokens: z.number().int().min(1).max(MAX_OUTPUT_TOKENS),
  /** The lesson step only. Absent: the lesson has the same limit as every other step (earlier proofs replay unchanged). */
  lessonMaxOutputTokens: z.number().int().min(1).max(LESSON_MAX_OUTPUT_TOKENS).optional() });
export type MeasuredCompletion = PinnedReply & { latencyMs: number };
export type ModelComplete = (options: RouterOptions & { provider: PinnedProvider }) => Promise<MeasuredCompletion>;
export type ModelFactoryInput = { blueprint: UnitBlueprint; context?: AuthoringContext;
  /** Binds the package evidence to this run (step 3e). Default: derived from the blueprint hash and recordedAt, so a replay is identical. */
  runId?: string;
  roleProviders: Record<FactoryRole, PinnedProvider>; budget: z.infer<typeof budgetSchema>;
  critiqueProvider?: PinnedProvider;
  /** Repository root holding the order's rules file (owner rule 5). Default: the working directory. */
  orderRulesRoot?: string;
  /** C6 manifest provenance, REQUIRED with no default (CoS 12-14): a default would mislabel either a live run as a fixture
   * or a fixture as AI generation (owner). runModelFactory refuses a missing or unknown value before any call. Optional in
   * the TYPE only so the byte-pinned historical live entries (__tests__/fixtures/factory-live-*) still compile unchanged;
   * every current caller passes it. */
  manifestProvenance?: Provenance;
  /** Check the order's own lesson rules as soon as the lesson is written, and refuse it there. Every paid run sets this, so
   * the other documents are never paid for on top of an incomplete lesson. The final package check runs either way. */
  refuseIncompleteLesson?: boolean;
  /** Owner 12-25: practise the lesson step only, with this many tries (2 to 5). Every later role stops before any call, so
   * such a run can never produce a package. Without it a role keeps its two attempts. */
  lessonPractice?: { attempts: number };
  /** A full run may give the lesson step 2 to 5 tries, inside the same calls and money. Every other role keeps its two. */
  lessonAttempts?: number;
  complete: ModelComplete; recordedAt: string };
export type ModelReceipt = { sequence: number; provider: PinnedProvider; model: string; family: string;
  promptKey: string; promptVersion: string; promptHash: string; requestHash: string; responseHash: string;
  status: "COMPLETED" | "FAILED_UNKNOWN_USAGE"; reservedTokens: number; reservedCostUSD: number;
  inputTokens: number | null; outputTokens: number | null; estimatedCostUSD: number | null; latencyMs: number | null };
export type TranscriptEntry =
  | { kind: "COMPLETED"; request: RouterOptions & { provider: PinnedProvider }; response: MeasuredCompletion }
  | { kind: "FAILED"; request: RouterOptions & { provider: PinnedProvider }; code: "factory_provider_call_failed" };
export type ModelProof = { schemaVersion: typeof MODEL_PROOF_VERSION; authority: "AI_DRAFT_ONLY";
  input: Omit<ModelFactoryInput, "complete">; transcript: TranscriptEntry[]; receipts: ModelReceipt[];
  reviewEvidence: Awaited<ReturnType<typeof runFactoryReviewPanel>>[];
  result: FactoryResult;
  runId: string;
  /** Step 3e: the contract post-check of this run's package, on run-bound evidence (blind solver, rubric reviewer). */
  packageCheck: PackageCheckV2;
  /** isLiveEligible(plan, packageCheck) AND packageCompleteness.packageComplete (CoS 12-15, T2 D4): never true without a
   * PASS, never before D-RET ships, and never for a package any C5 check REFERs or REJECTs. */
  liveEligible: boolean;
  /** C5 package completeness (CoS packageCompleteness, lesson requirements from the order's rules): the ONE verdict that
   * gate 1 (liveEligible) and gate 2 (the PACKAGE_COMPLETENESS run stage) both read. Codes are content-free. */
  packageCompleteness: Pick<PackageCompleteness, "version" | "packageComplete" | "resources"> & { lessonRequirements: "ORDER_RULES" | "NOT_SUPPLIED" };
  /** Owner rule 5 / CoS condition 2: which order rules this run used (path, sha256 of the committed blob), or null. */
  orderRules: ReturnType<typeof rulesReceipt>;
  /** M1 C2b: per teacher guide, the plan digest, assembly status and section receipts (bytes stay in the executor evidence). */
  teacherGuides: { resourceId: string; planDigest: string; rulesSha256: string | null; status: AssemblyResult["status"]; sectionReceipts: SectionReceipt[]; codes: string[] }[];
  /** C6 (T2 ruling 12-14): trusted assembly records, the manifest gate and the package manifest of this run. */
  packageAssembly: Omit<ReturnType<typeof assemblePackage>, "verdict">;
  proofHash: string };
export const responseHash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
/** The pinned lesson as a teacher-guide section receives it: `formativeKey` objects removed at any depth. */
export const SECTION_LESSON_PROJECTION = "FORMATIVE_KEYS_REMOVED";
export function withoutFormativeKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutFormativeKeys);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([k]) => k !== "formativeKey").map(([k, v]) => [k, withoutFormativeKeys(v)]));
}
/** All calls of one run together. 39 calls of 90 seconds are 58.5 minutes, so the time limit never stops a run that its call limit allows. */
export const RUN_TIME_LIMIT_MS = 60 * 60_000;
/** Two attempts, or the number set for a practice or a full run (never both); anything outside 2 to 5 is refused. */
const lessonAttempts = (input: Pick<ModelFactoryInput, "lessonPractice" | "lessonAttempts">): number => {
  if (input.lessonPractice && input.lessonAttempts !== undefined) throw new Error("factory_lesson_practice_invalid");
  const attempts = input.lessonPractice?.attempts ?? input.lessonAttempts ?? 2;
  if (!Number.isInteger(attempts) || attempts < 2 || attempts > 5) throw new Error("factory_lesson_practice_invalid");
  return attempts;
};
/** One derivation of a run's identity, shared by the executors (section receipts) and the proof (runId). */
export const executionIdFor = (input: Pick<ModelFactoryInput, "runId" | "recordedAt">, blueprint: UnitBlueprint) =>
  input.runId ?? `model-${blueprint.contentHash.slice(0, 16)}-${responseHash(input.recordedAt).slice(0, 12)}`;

/**
 * Paid-call gate (auditor P2-5 / re-audit P2-1, P2-2). Module-private: nothing outside this module can mint a gated
 * completion. createModelExecutors issues one per executor set, bound to that set's blueprint contentHash; the
 * completion itself refuses at call time when the plan failed the pre-check. Every other paid entry point (the review
 * panel) accepts only a gated completion, and only for artifacts pinned to the same blueprint.
 */
const paidCallGates = new WeakMap<object, string>();
export function assertPaidCallGated(complete: unknown, artifacts: readonly { blueprint?: { contentHash?: string } }[]): void {
  const blueprintHash = typeof complete === "function" ? paidCallGates.get(complete) : undefined;
  if (!blueprintHash) throw new Error("factory_paid_call_ungated");
  if (artifacts.some(artifact => artifact.blueprint?.contentHash !== blueprintHash)) throw new Error("factory_paid_call_blueprint_mismatch");
}

// Role prompts factory.v2.<role>@1.0.0 are registered by their archives (imports above).

/** Model-backed implementations of the existing role contract. No persistence or release writer. */
export function createModelExecutors(input: ModelFactoryInput): FactoryExecutors & {
  receipts: ModelReceipt[]; transcript: TranscriptEntry[];
  complete: ModelComplete;
  reviewEvidence: Awaited<ReturnType<typeof runFactoryReviewPanel>>[];
  /** The order rules this executor set is bound to (null when the order has none). */
  orderRules: LoadedOrderRules | null;
  /** M1 C2b assembly evidence per TEACHER_GUIDE: canonical plan, assembler result (with section receipts) and retained units. */
  teacherGuides: Map<string, { plan: TeacherGuidePlan; result: AssemblyResult; units: RetainedUnit[]; renderedUnits: string[] }>;
  /** C6: request sha256 of the accepted response per protected document; derived records per document; superseded requests. */
  acceptedRequest: Map<string, string>;
  protectedDerivation: Map<string, ProtectedSectionRecord[]>;
  finalRequest: (unit: string) => string | undefined;
  superseded: () => Set<string>;
} {
  const roleProviders = routingSchema.parse(input.roleProviders);
  const budget = budgetSchema.parse(input.budget);
  const blueprint = parseBlueprint(input.blueprint); // verifies contentHash, so provenance cannot be forged
  // Owner rule 5: order-specific data comes from the bound rules file next to the order; fail closed when malformed or mismatched.
  const orderRules = loadOrderRules(blueprint, input.orderRulesRoot ?? ".");
  if (budget.calls > callCeiling(blueprint, orderRules)) throw new Error("factory_budget_calls_over_ceiling");
  // Package Contract v2 pre-check (founder Decision 2). A gated completion is issued for every executor set; it refuses
  // at call time, before any reservation, when the plan is invalid.
  const plan = validatePackagePlan(blueprint);
  const context = input.context ?? { grade: blueprint.grade, subject: blueprint.subject, ageBand: ageBandForGrade(blueprint.grade),
    ...(blueprint.teachingRegistryVersion ? { teachingRegistryVersion: blueprint.teachingRegistryVersion } : {}),
    objectives: blueprint.objectives, sourceBindingHash: blueprint.contentHash,
    brief: { grade: blueprint.grade, subject: blueprint.subject, ageBand: ageBandForGrade(blueprint.grade),
      objectives: blueprint.objectives, sourcePins: blueprint.sources, sourceBindingHash: blueprint.contentHash,
      outcomes: blueprint.outcomes, misconceptions: blueprint.misconceptions, support: blueprint.support,
      ...(blueprint.packageRequirements ? { packageRequirements: blueprint.packageRequirements } : {}),
      bindingState: "PROPOSED_DRAFT_ONLY", ontologyReleaseBound: false,
      // No governed release, so no governed misconception catalogue: stated, never inferred (CoS routing 2026-11-18 item 3).
      governedMisconceptions: [], governedMisconceptionState: "UNBOUND_NO_GOVERNED_RELEASE" } };
  const teachingValidation = blueprint.teachingRegistryVersion ? factoryValidation({ registryVersion: blueprint.teachingRegistryVersion,
    instructionStandard: "liberialearn-v4-instruction/1.1.0", ...(blueprint.instructionalRole ? { instructionalRole: blueprint.instructionalRole } : {}) }) : undefined;
  const authors = FACTORY_ROLES.filter(role => role !== "INDEPENDENT_QUALITY_REVIEWER" && role !== "GOVERNANCE_RELEASE").map(role => roleProviders[role]);
  assertIndependentRouting(authors, [roleProviders.INDEPENDENT_QUALITY_REVIEWER, input.critiqueProvider ?? "grok"]);
  const receipts: ModelReceipt[] = [], transcript: TranscriptEntry[] = [];
  const reviewEvidence: Awaited<ReturnType<typeof runFactoryReviewPanel>>[] = [];
  let calls = 0, tokens = 0, usd = 0, poisoned = false;
  const started = Date.now();
  /** The run's identity (= the proof's runId): binds every retained section unit to this execution (T2 REVISE 1). */
  const executionId = executionIdFor(input, blueprint);
  const complete: ModelComplete = async (options: RouterOptions & { provider: PinnedProvider }) => {
    // Step 3e: declared fields that only the post-check can evaluate do not block; runModelFactory always post-checks.
    const blocking = blockingPlanProblems(plan);
    if (blocking.length) throw new Error(`factory_plan_invalid:${blocking.join(",")}`);
    const config = PINNED_MODELS[options.provider];
    if (!config || poisoned) throw new Error("factory_provider_or_budget_invalid");
    const usage = options.aiUsage;
    if (!usage?.promptKey || !usage.promptVersion || !usage.promptHash) throw new Error("factory_prompt_provenance_required");
    const maxTokens = usage.promptKey === "curriculum.v2.lesson" ? budget.lessonMaxOutputTokens ?? budget.maxOutputTokens : budget.maxOutputTokens;
    // UTF-8 bytes plus message framing is a conservative upper bound, not average token usage.
    const inputBound = Buffer.byteLength(JSON.stringify(options.messages), "utf8") + 1024 + (options.responseSchema ? Buffer.byteLength(JSON.stringify(options.responseSchema), "utf8") : 0);
    const tokenBound = inputBound + maxTokens;
    const costBound = (inputBound * config.input + maxTokens * config.output) / 1e6;
    if (Date.now() - started > RUN_TIME_LIMIT_MS || calls + 1 > budget.calls || tokens + tokenBound > budget.tokens || usd + costBound > budget.usd) throw new Error("factory_budget_exhausted");
    // Failed calls retain the reservation: their actual provider charge is unknown.
    calls++; tokens += tokenBound; usd += costBound;
    const request = { ...options, maxTokens, modelOverride: config.model };
    let result: MeasuredCompletion;
    try {
      result = await input.complete(structuredClone(request));
    } catch {
      transcript.push({ kind: "FAILED", request: structuredClone(request), code: "factory_provider_call_failed" });
      receipts.push({ sequence: transcript.length, provider: options.provider, model: config.model, family: config.family,
        promptKey: usage.promptKey, promptVersion: usage.promptVersion, promptHash: usage.promptHash,
        requestHash: digest("factory-model-request/1", request), responseHash: responseHash("factory_provider_call_failed"),
        status: "FAILED_UNKNOWN_USAGE", reservedTokens: tokenBound, reservedCostUSD: costBound,
        inputTokens: null, outputTokens: null, estimatedCostUSD: null, latencyMs: null });
      throw new Error("factory_provider_call_failed");
    }
    if (result.budgetBlocked || !matchesPinnedModel(options.provider, result.model) ||
        ![result.inputTokens, result.outputTokens].every(value => Number.isInteger(value) && value >= 0) ||
        !Number.isFinite(result.estimatedCostUSD) || result.estimatedCostUSD < 0 ||
        !Number.isFinite(result.latencyMs) || result.latencyMs < 0 ||
        result.inputTokens > inputBound || result.outputTokens > maxTokens || result.estimatedCostUSD > costBound) {
      poisoned = true;
      throw new Error("factory_completion_usage_or_model_invalid");
    }
    tokens += result.inputTokens + result.outputTokens - tokenBound;
    usd += result.estimatedCostUSD - costBound;
    transcript.push({ kind: "COMPLETED", request: structuredClone(request), response: structuredClone(result) });
    receipts.push({ sequence: transcript.length, provider: options.provider, model: result.model, family: config.family,
      status: "COMPLETED", reservedTokens: tokenBound, reservedCostUSD: costBound,
      promptKey: usage.promptKey, promptVersion: usage.promptVersion, promptHash: usage.promptHash,
      requestHash: digest("factory-model-request/1", request), responseHash: responseHash(result.content),
      inputTokens: result.inputTokens, outputTokens: result.outputTokens, estimatedCostUSD: result.estimatedCostUSD, latencyMs: result.latencyMs });
    // Refused here, for every caller, after the cost and receipt are recorded. A reply that used the whole output budget
    // counts as cut off whatever it reports (owner 12-14, C2 item 4).
    const unusable = result.unusable ?? (result.outputTokens >= maxTokens ? "truncated" : undefined);
    if (unusable) throw new UnusableResponse(unusable);
    return result;
  };
  paidCallGates.set(complete, blueprint.contentHash);
  const authoredDrafts = new Map<string, ResourceDraft>();
  /** M1 C2b: retained section units by `<guideId>#<sectionId>`, and the assembly evidence per guide (plan, result, units). */
  const sectionUnits = new Map<string, RetainedUnit>();
  const teacherGuides = new Map<string, { plan: TeacherGuidePlan; result: AssemblyResult; units: RetainedUnit[]; renderedUnits: string[] }>();
  /** C6: every dispatched request per unit (resource id or `<guide>#<section>`), in order; all but the last are superseded. */
  const unitRequests = new Map<string, string[]>();
  const dispatchedFor = (unit: string, requestSha256: string) => unitRequests.set(unit, [...(unitRequests.get(unit) ?? []), requestSha256]);
  /** C6: the final accepted request of each per-resource authored draft. */
  const acceptedRequest = new Map<string, string>();
  /** C6: derivation records of the protected documents assembled by the executor (latest attempt). */
  const protectedDerivation = new Map<string, ProtectedSectionRecord[]>();
  const requestHashOf = (request: RouterOptions & { provider: PinnedProvider }) =>
    digest("factory-model-request/1", { ...request, maxTokens: budget.maxOutputTokens, modelOverride: PINNED_MODELS[request.provider].model });
  function bind(task: ExecutorInput & { role: FactoryRole }) {
    if (task.attempt < 1 || task.attempt > (task.role === "LESSON_AUTHOR" ? lessonAttempts(input) : 2)) throw new Error("factory_repair_limit");
    if (task.blueprint.contentHash !== blueprint.contentHash || context.grade !== blueprint.grade || context.subject !== blueprint.subject ||
        context.objectives.length !== blueprint.objectives.length ||
        blueprint.objectives.some(objective => !context.objectives.some(bound => bound.id === objective.id && bound.statement === objective.statement))) throw new Error("factory_context_binding_mismatch");
  }
  /**
   * M1 C2b (T2 D2): six section calls for one TEACHER_GUIDE, then the trusted assembler. A section is reused byte-identically
   * when its input digest is unchanged and no code names it; refused sections come back as `<code>:<guideId>#<sectionId>`;
   * an unassignable contradiction REFERs (stops; never auto-retried); never a whole-guide retry.
   */
  const authorTeacherGuide = async (resource: UnitBlueprint["resources"][number], task: ExecutorInput, codesFor: Map<string, string[]>):
    Promise<{ draft?: ResourceDraft; refused: string[] }> => {
    const lesson = task.dependencies.find(d => resource.dependsOn.includes(d.id) && (d.payload as { kind?: string }).kind === "LESSON");
    if (!lesson) return { refused: [`teacher_guide_lesson_unavailable:${resource.id}`] };
    const guidePlan = teacherGuidePlan(blueprint, resource.id, { id: lesson.id, version: lesson.version, contentHash: lesson.contentHash }, orderRules);
    const sectionPrompt = getPrompt("factory.v2.teacher_guide_section", "1.0.0");
    // Protected answer material of every assessment so far: the guide may never contain it (checked by the assembler).
    const secrets = task.dependencies.flatMap(d => {
      const p = d.payload as { kind?: string; items?: never[]; specs?: never[] };
      return p.kind === "ASSESSMENT" ? protectedStrings(p.items ?? [], p.specs ?? []) : [];
    });
    const refusedHere: string[] = [];
    const units: RetainedUnit[] = [];
    for (const section of guidePlan.sections) {
      const key = `${resource.id}#${section.sectionId}`;
      const inputDigest = sectionInputDigest(guidePlan, section.sectionId);
      const named = codesFor.get(key) ?? [];
      const prior = sectionUnits.get(key);
      if (prior && prior.inputDigest === inputDigest && !named.length) { units.push(prior); continue; }
      // No sibling responses and no protected answers: the plan, this section and the pinned lesson only.
      // Data minimisation (CoS 12-14): sections get the lesson's teaching content, never its formative answer keys.
      const brief = JSON.stringify({ plan: guidePlan, section, lesson: { id: lesson.id, version: lesson.version, contentHash: lesson.contentHash,
        projection: SECTION_LESSON_PROJECTION, payload: withoutFormativeKeys(lesson.payload) },
        attempt: task.attempt, previousValidationCodes: named });
      const sectionRequest = { provider: roleProviders[resource.role], responseFormat: "json" as const, forceSmartTier: true,
        messages: [{ role: "user" as const, content: buildPrompt(sectionPrompt.key, { brief: `${sectionContract(guidePlan, section.sectionId)}\n\nINPUT: ${brief}` }) }],
        aiUsage: { route: "factory-model-proof", feature: "curriculum" as const, promptKey: sectionPrompt.key, promptVersion: sectionPrompt.version, promptHash: sectionPrompt.hash } };
      // The exact transmitted request, hashed as the gate hashes it (= that call's receipt requestHash).
      const requestSha256 = digest("factory-model-request/1", { ...sectionRequest, maxTokens: budget.maxOutputTokens, modelOverride: PINNED_MODELS[sectionRequest.provider].model });
      let response: MeasuredCompletion;
      dispatchedFor(key, requestSha256);
      try {
        response = await complete(sectionRequest);
      } catch (error) {
        if (error instanceof UnusableResponse) { refusedHere.push(`${error.code}:${key}`); continue; }
        if (error instanceof Error && error.message.startsWith("factory_") && error.message !== "factory_provider_call_failed") throw error;
        throw new Error(`provider_settlement_unknown:${key}`);
      }
      const unit: RetainedUnit = { sectionId: section.sectionId, attempt: task.attempt, inputDigest, retainedBytes: response.content,
        outputDigest: bytesDigest(response.content), promptKey: sectionPrompt.key, promptVersion: sectionPrompt.version, promptHash: sectionPrompt.hash,
        executionId, requestSha256 };
      sectionUnits.set(key, unit);
      units.push(unit);
    }
    if (refusedHere.length) return { refused: refusedHere };
    let result = assembleTeacherGuide(guidePlan, units, { protectedStrings: secrets, executionId });
    // Check the structured script before rendering removes phase roles. Never send
    // reviewer excerpts or live assessment prompts back to the section author.
    if (result.status === "ASSEMBLED") {
      const phases = teacherGuideCheckPhases(guidePlan);
      if (!phases) {
        result = { status: "REFER", codes: ["tg_phase_roles_unresolved"] };
      } else {
        const livePrompts = task.dependencies.flatMap(d => {
          const payload = d.payload as { kind: string; items?: { stimulus: { prompt: string } }[] };
          return payload.kind === "ASSESSMENT" ? (payload.items ?? []).map(item => item.stimulus.prompt) : [];
        });
        const findings = checkTeacherGuideCompleteness(resource.id, result.guide, { ...phases, livePrompts });
        if (findings.length) {
          result = { status: "REFER", codes: findings.map(f => `tg_c5_${f.result}_${f.rule}:${f.path}`) };
        }
      }
    }
    const rendered = result.status === "ASSEMBLED" ? renderTeacherGuideWithUnits(result.guide, `Teacher guide (${resource.objectiveIds.join(", ")})`) : null;
    teacherGuides.set(resource.id, { plan: guidePlan, result, units, renderedUnits: rendered?.units ?? [] });
    if (result.status === "REFER") return { refused: ["teacher_guide_referred"] }; // unscoped on purpose: the retry plan stops
    if (result.status === "REFUSED") {
      const scoped = result.codes.map(code => {
        const at = code.lastIndexOf(":"), sid = code.slice(at + 1);
        return guidePlan.sections.some(x => x.sectionId === sid) ? `${code.slice(0, at)}:${resource.id}#${sid}` : code;
      });
      for (const code of scoped) sectionUnits.delete(code.slice(code.lastIndexOf(":") + 1)); // refused bytes never count again
      return { refused: scoped };
    }
    const draft = parseResourceDraft({ id: resource.id, version: blueprint.version, payload: rendered!.document });
    return { draft, refused: [] };
  };
  // Why the last lesson was refused, as closed codes. Without this a second paid attempt repeats the first request word for word.
  let lessonRefusal: readonly string[] = [], lessonReply: string | null = null;
  // Only the OpenAI pin enforces a format here; another writer keeps the plain JSON request.
  const enforceFormat = roleProviders.LESSON_AUTHOR === "openai" && !!blueprint.instructionStandard;
  const lastReply = () => { const recorded = transcript.at(-1); return recorded?.kind === "COMPLETED" ? enforceFormat ? withoutNulls(recorded.response.content) : recorded.response.content : null; };
  const execute = (role: FactoryRole) => async (task: ExecutorInput): Promise<ResourceDraft[]> => {
    if (role === "GOVERNANCE_RELEASE") return [];
    bind({ ...task, role });
    if (role === "INDEPENDENT_QUALITY_REVIEWER") {
      reviewEvidence.push(await runFactoryReviewPanel({ artifacts: task.dependencies, authors,
        evaluate: roleProviders.INDEPENDENT_QUALITY_REVIEWER, critique: input.critiqueProvider ?? "grok", complete }));
      return [];
    }
    const resources = blueprint.resources.filter(resource => resource.role === role);
    // C1 (first paid canary, 2026-12-14): a role with no planned resources makes NO provider call, for every authoring
    // role. canary-1 dispatched the empty CURRICULUM_ARCHITECT, the model invented 11 plan-metadata resources twice, and the
    // run failed. The manager's set-equality check is unchanged (0 drafts expected, 0 returned); validation is not relaxed.
    if (!resources.length) return [];
    if (input.lessonPractice && role !== "LESSON_AUTHOR") throw new Error("factory_lesson_practice_only");
    if (role === "LESSON_AUTHOR") {
      const lessonRules = lessonRequirementsOf(orderRules);
      const options = { standard: blueprint.instructionStandard ? "V4" as const : "V2_LEGACY" as const, enforceFormat,
        ...(lessonRules ? { lessonRequirements: lessonRequirementRules(lessonRules) } : {}), validation: teachingValidation, now: () => new Date(input.recordedAt), complete: (options: RouterOptions) => complete({ ...options, provider: roleProviders[role] }) };
      // The manager's own checks of the finished lesson, by code only (`<code>:<detail>`); a code outside the closed family is dropped.
      const managerCodes = (task.previousFailures.at(-1) ?? "").split(";").map(code => code.trim().split(":")[0])
        .filter(head => RETRY_CODE_FAMILY.has(head) || LESSON_CODES.has(head) || head.startsWith("v4_standard_") && V4_REFUSAL_CODES.has(head.slice("v4_standard_".length)));
      const refusal = task.attempt > 1 ? [...new Set([...lessonRefusal, ...managerCodes])] : [];
      const attempt = { ...options, ...(refusal.length ? { previousRefusal: refusal, ...(lessonReply ? { previousReply: lessonReply } : {}) } : {}) };
      lessonReply = null; // a reply that was cut off or unusable is never sent back
      let outcome: AssemblyOutcome | CandidateDraftOutcome;
      try {
        outcome = "sourceBindingHash" in context
          ? await generateCurriculumLessonV2({ ...attempt, assembly: "CANDIDATE_ONLY", context })
          : await generateCurriculumLessonV2({ ...attempt, context });
      } catch (error) { lessonRefusal = error instanceof UnusableResponse ? [error.code] : []; throw error; }
      // An accepted draft can still be refused by the manager for a teaching gap, so the gaps are kept for the next attempt.
      lessonRefusal = outcome.status === "REJECTED" ? outcome.retryCodes ?? [] : "gaps" in outcome ? outcome.gaps.filter(gap => gap.severity === "BLOCKING").map(gap => {
        const short = /: ([A-Za-z]+) (\d+) of (\d+)/.exec(gap.detail);
        const share = /^Only (\d{1,3})% of learner time/.exec(gap.detail);
        return `${gap.code.toLowerCase()}${share ? `_${share[1]}_percent_of_time` : short ? `_${short[1].toLowerCase()}_${short[2]}_of_${short[3]}` : ""}`;
      }) : [];
      lessonReply = lastReply();
      const unmetIn = (scenes: unknown) => lessonRules && input.refuseIncompleteLesson ? [...new Set(checkLessonCompleteness(resources[0].id, { scenes } as never, lessonRules).map(lessonFindingCode))] : [];
      if (outcome.status === "REJECTED" && lessonReply) {
        // Attempts are few, so the next one is told the later checks' faults too, when the lesson could be read at all.
        try { lessonRefusal = [...lessonRefusal, ...unmetIn(parseCandidateLessonV2(lessonReply, teachingValidation).scenes)]; } catch { /* not readable: the first codes say why */ }
      }
      if (outcome.status === "REJECTED") throw new Error(`factory_lesson_rejected:${outcome.errors.join(";")}`);
      if (resources.length !== 1 || resources[0].kind !== "LESSON") throw new Error("factory_single_lesson_resource_required");
      if (!lessonReply) throw new Error("factory_lesson_response_missing");
      const candidate = parseCandidateLessonV2(lessonReply, teachingValidation);
      const unmet = unmetIn(candidate.scenes);
      if (unmet.length) {
        lessonRefusal = [...lessonRefusal, ...unmet];
        throw new Error(`factory_lesson_rejected:${unmet.join(";")}`);
      }
      return [{ id: resources[0].id, version: blueprint.version, payload: { kind: "LESSON", candidate } }];
    }
    // M1 C2: one call per planned resource, each carrying the contract generated from the validator's own schemas.
    const prompt = getPrompt(`factory.v2.${role.toLowerCase()}`, AUTHORING_PROMPT_VERSION);
    if (getPrompt(prompt.key).version !== prompt.version) throw new Error("factory_prompt_version_not_current");
    // Atlas C2 REVISE (12-14): route typed codes to the exact unit; stop, never replay the role, on anything else.
    // Units: each resource, plus each section of a TEACHER_GUIDE (T2 D2: only failed sections are retried).
    const guideSectionIds = (rid: string) => [TEACHER_SUPPORT_ID, ...(blueprint.packageRequirements?.phases ?? []).map(p => p.phase)].map(sid => `${rid}#${sid}`);
    // Section-level authoring applies when the order defines timed phases; otherwise the guide is one per-resource unit.
    const sectioned = (r: { kind: string }) => r.kind === "TEACHER_GUIDE" && (blueprint.packageRequirements?.phases?.length ?? 0) > 0;
    const unitIds = resources.flatMap(r => (sectioned(r) ? [r.id, ...guideSectionIds(r.id)] : [r.id]));
    const governedIds = [...blueprint.resources.map(r => r.id), ...blueprint.assessmentPlan.flatMap(t => t.itemIds)];
    const plan = task.attempt > 1 ? retryPlan(task.previousFailures, unitIds, governedIds) : { stop: null, codesFor: new Map<string, string[]>() };
    if (plan.stop) throw new Error(`factory_retry_stopped:${plan.stop}`); // no dispatch at all
    const drafts: ResourceDraft[] = [];
    const refused: string[] = [];
    const regenerated = new Set<string>();
    // Every planned resource is attempted; all refusals are reported together, so a retry regenerates only those.
    for (const resource of resources) {
      const own = [...plan.codesFor].filter(([unit]) => unit === resource.id || unit.startsWith(`${resource.id}#`)).flatMap(([, codes]) => codes);
      const prior = authoredDrafts.get(resource.id);
      // A success is reused byte-identically unless it was named, or a same-role dependency it was built on is regenerated
      // (old successes never count against a new input, T2 D2).
      const dependencyChanged = resource.dependsOn.some(id => regenerated.has(id));
      if (task.attempt > 1 && prior && !own.length && !dependencyChanged) { drafts.push(prior); continue; }
      regenerated.add(resource.id);
      // A dependency authored by this same role earlier in this attempt is delivered as a draft (the manager pins it after
      // validation). If it was refused, this resource is held back with a code, never authored without its dependency.
      const unavailable = resource.dependsOn.filter(id => resources.some(r => r.id === id) && !drafts.some(d => d.id === id));
      if (unavailable.length) { refused.push(...unavailable.map(id => `dependency_unavailable:${id}:${resource.id}`)); continue; }
      const available = [...task.dependencies, ...drafts.map(d => ({ ...d, draftInThisAttempt: true as const }))] as { id: string; payload: unknown }[];
      if (sectioned(resource)) {
        const outcome = await authorTeacherGuide(resource, task, plan.codesFor);
        if (!outcome.draft) { refused.push(...outcome.refused); continue; }
        authoredDrafts.set(resource.id, outcome.draft); drafts.push(outcome.draft); continue;
      }
      const contract = authoringContract(blueprint, resource, orderRules);
      const brief = JSON.stringify({ blueprint, resource, dependencies: authorDependencies(resource, available),
        attempt: task.attempt, previousValidationCodes: own });
      let response: MeasuredCompletion;
      const resourceRequest = { provider: roleProviders[role], responseFormat: "json" as const, forceSmartTier: true,
        // The contract travels inside the gated {{brief}} (the template's only runtime input, A6 lock rule).
        messages: [{ role: "user" as const, content: buildPrompt(prompt.key, { brief: `${contract.text}\n\nINPUT: ${brief}` }) }],
        aiUsage: { route: "factory-model-proof", feature: "curriculum" as const, promptKey: prompt.key, promptVersion: prompt.version, promptHash: prompt.hash } };
      const resourceRequestSha256 = requestHashOf(resourceRequest);
      dispatchedFor(resource.id, resourceRequestSha256);
      try {
        response = await complete(resourceRequest);
      } catch (error) {
        if (error instanceof UnusableResponse) { refused.push(`${error.code}:${resource.id}`); continue; }
        // Refused BEFORE dispatch by the gate (budget, plan, model pin...): nothing was spent. Its own code ends the role
        // unchanged (the retry plan stops on it). Only a failure after dispatch has an unknown settlement.
        if (error instanceof Error && error.message.startsWith("factory_") && error.message !== "factory_provider_call_failed") throw error;
        // After dispatch the usage settlement is unknown: stop the role now, never replay it.
        throw new Error(`provider_settlement_unknown:${resource.id}`);
      }
      let draft: ResourceDraft;
      try {
        const parsed = z.strictObject({ resources: z.array(z.unknown()).length(1) }).parse(JSON.parse(response.content));
        const value = parsed.resources[0] as { id?: unknown } | null;
        if (!value || value.id !== resource.id) throw new Error("resource_id_mismatch");
        // Integrity fields are computed by trusted code; the strict parse and validateArtifact run unchanged afterwards.
        draft = parseResourceDraft(sealResourceDraft(value));
      } catch (error) {
        refused.push(...failureCodes(error).map(code => `${code}:${resource.id}`));
        continue;
      }
      authoredDrafts.set(resource.id, draft);
      acceptedRequest.set(resource.id, resourceRequestSha256);
      drafts.push(draft);
    }
    // C6 (T2 ruling §1): the protected documents this role authors are completed deterministically from the exact
    // validated items and specs of every assessment already produced (task.dependencies), independent of dependsOn.
    const protectedIds = resources.filter(r => r.kind === "ANSWER_KEY" || r.kind === "RUBRIC").map(r => r.id);
    if (!refused.length && protectedIds.length) {
      const authoredDocs = drafts.filter(d => protectedIds.includes(d.id)).map(d => ({ ...d, contentHash: "", dependencies: [] }) as unknown as FactoryArtifact);
      const derived = deriveProtectedDocuments(blueprint, [...task.dependencies, ...authoredDocs], { executionId });
      if (derived.status === "REFUSED") refused.push(...derived.codes.map(code => scopeToDocument(code, protectedIds)));
      else {
        for (const id of protectedIds) {
          const at = drafts.findIndex(d => d.id === id);
          if (at >= 0 && derived.documents[id]) drafts[at] = { ...drafts[at], payload: derived.documents[id] };
          protectedDerivation.set(id, derived.records.filter(r => r.documentId === id));
        }
      }
    }
    if (refused.length) throw new Error(refused.join(";"));
    return drafts;
  };
  const superseded = () => new Set([...unitRequests.values()].flatMap(list => list.slice(0, -1)));
  return Object.assign(Object.fromEntries(FACTORY_ROLES.map(role => [role, execute(role)])) as FactoryExecutors,
    { receipts, transcript, complete, reviewEvidence, teacherGuides, orderRules, acceptedRequest, protectedDerivation, superseded, finalRequest: (unit: string) => unitRequests.get(unit)?.at(-1) });
}

// 1.0.0 stays in the registry history (it returned bare PASS/REVISE strings; Atlas Package V2 P2-2 found that
// insufficient). 1.1.0 is registered after it and is therefore the current version used below.
// factory.v2.rubric-reviewer 1.0.0 / 1.1.0 are registered by their archives (imports above); 1.1.0 is used below.
const solverOutput = z.strictObject({ responses: z.array(z.unknown()).max(500) });

export async function runModelFactory(input: ModelFactoryInput): Promise<ModelProof> {
  if (input.manifestProvenance !== "FIXTURE" && input.manifestProvenance !== "MODEL") throw new Error("factory_manifest_provenance_required");
  const blueprint = parseBlueprint(input.blueprint);
  const plan = validatePackagePlan(blueprint);
  const blocking = blockingPlanProblems(plan);
  if (blocking.length) throw new Error(`factory_plan_invalid:${blocking.join(",")}`);
  const executors = createModelExecutors(input);
  const actors = Object.fromEntries(FACTORY_ROLES.map(role => [role, { kind: "AI" as const, agentId: `factory-model:${role}`,
    modelFamily: PINNED_MODELS[input.roleProviders[role]].family, modelId: PINNED_MODELS[input.roleProviders[role]].model, sessionId: `factory-model:${role}` }]));
  const runId = executionIdFor(input, blueprint);
  const evaluate = input.roleProviders.INDEPENDENT_QUALITY_REVIEWER, critique = input.critiqueProvider ?? "grok";
  const solverPrompt = getPrompt("factory.v2.answer-key-solver", "1.0.0");
  const identity = (provider: PinnedProvider, role: string) => ({ kind: "AI" as const, agentId: `factory-model:${role}`, modelFamily: PINNED_MODELS[provider].family,
    modelId: PINNED_MODELS[provider].model, sessionId: `factory-model:${role}` });
  // Step 3e: authoring, the blind solver and the rubric reviewer all run through the gated completion, and the contract
  // post-check (checkPackageV2) runs on the evidence runPackageV2 issues for this run.
  const run = await runPackageV2({ blueprint, runId, executors, actors, maxAttempts: 2, maxAttemptsByRole: { LESSON_AUTHOR: lessonAttempts(input) },
    solver: { actor: identity(evaluate, "BLIND_SOLVER"), solve: async (projection) => solverOutput.parse(JSON.parse((await executors.complete({
      provider: evaluate, responseFormat: "json", forceSmartTier: true,
      messages: [{ role: "user", content: buildPrompt(solverPrompt.key, { brief: JSON.stringify(projection) }) }],
      aiUsage: { route: "factory-blind-solver", feature: "curriculum", promptKey: solverPrompt.key, promptVersion: solverPrompt.version, promptHash: solverPrompt.hash } })).content)).responses },
    rubricReviewer: { actor: identity(critique, "RUBRIC_REVIEWER"), review: async (reviewInput) => JSON.parse((await executors.complete({
      provider: critique, responseFormat: "json", forceSmartTier: true,
      messages: [{ role: "user", content: buildPrompt(rubricReviewPrompt.key, { brief: JSON.stringify(reviewInput) }) }],
      aiUsage: { route: "factory-rubric-review", feature: "curriculum", promptKey: rubricReviewPrompt.key, promptVersion: rubricReviewPrompt.version, promptHash: rubricReviewPrompt.hash } })).content) } });
  // The advisory P2B panel spends calls only on a package that passed the contract.
  const authors = [...new Set(FACTORY_ROLES.filter(role => role !== "INDEPENDENT_QUALITY_REVIEWER" && role !== "GOVERNANCE_RELEASE").map(role => input.roleProviders[role]))];
  const reviewEvidence = run.check.status === "PASS"
    ? [await runFactoryReviewPanel({ artifacts: run.result.artifacts, authors, evaluate, critique, complete: executors.complete })]
    : [];
  const guides = [...executors.teacherGuides].filter(([, g]) => g.result.status === "ASSEMBLED").map(([guideId, g]) => ({ guideId, renderedUnits: g.renderedUnits,
    sectionReceipts: g.result.status === "ASSEMBLED" ? g.result.guide.sectionReceipts : [] }));
  const lessonRequirements = lessonRequirementsOf(executors.orderRules);
  const { verdict, ...packageAssembly } = assemblePackage({ blueprint, lessonRequirements, artifacts: run.result.artifacts, executionId: runId,
    rulesSha256: rulesReceipt(executors.orderRules)?.sha256 ?? "no-order-rules", dispatched: executors.receipts.map(r => r.requestHash),
    finalRequest: executors.finalRequest, superseded: executors.superseded(), documentRequests: Object.fromEntries(executors.acceptedRequest),
    derivation: [...executors.protectedDerivation.values()].flat(), guides, packageCheckPassed: run.check.status === "PASS",
    provenance: input.manifestProvenance });
  const packageCompleteness = { version: verdict.version, packageComplete: verdict.packageComplete, resources: verdict.resources,
    lessonRequirements: lessonRequirements ? "ORDER_RULES" as const : "NOT_SUPPLIED" as const };
  const { complete: _complete, ...request } = input;
  const body = { schemaVersion: MODEL_PROOF_VERSION, authority: "AI_DRAFT_ONLY" as const, input: request,
    transcript: executors.transcript, receipts: executors.receipts, reviewEvidence, result: run.result, runId, packageCheck: run.check,
    liveEligible: packageAssembly.status === "BOUND" && liveEligibleWith(isLiveEligible(plan, run.check), packageCompleteness), packageCompleteness,
    orderRules: rulesReceipt(executors.orderRules),
    teacherGuides: [...executors.teacherGuides].map(([resourceId, g]) => ({ resourceId, planDigest: g.plan.planDigest, rulesSha256: g.plan.rulesSha256,
      status: g.result.status, sectionReceipts: g.result.status === "ASSEMBLED" ? g.result.guide.sectionReceipts : [], codes: g.result.status === "ASSEMBLED" ? [] : g.result.codes })),
    packageAssembly };
  requireFields(body, currentFields);
  return { ...body, proofHash: digest(body.schemaVersion, body) };
}

/**
 * Keyless HISTORY replay (auditor P2-6): a proof recorded before Package Contract v2, whose plan the pre-check now refuses,
 * cannot be re-executed (that would need the gate to pass). Its integrity is verified (proof hash), its recorded status is
 * returned as history, and the current gate refusal is returned with it. A proof whose plan is valid replays in full.
 * The hash proves INTEGRITY (the record is unchanged), not AUTHENTICITY (who produced it): recordedStatus is never
 * acceptance evidence.
 */
export function replayHistoricalProof(proof: ModelProof): { history: true; recordedStatus: FactoryResult["status"]; gateRefusal: readonly string[] } {
  inspectArchivedProof(proof);
  const plan = validatePackagePlan(parseBlueprint(proof.input.blueprint));
  if (plan.valid) throw new Error("factory_history_replay_plan_now_valid_use_replayModelProof");
  return { history: true, recordedStatus: proof.result.status, gateRefusal: plan.problems };
}

/** Replay is keyless and refuses changed inputs, missing calls, extra calls, or altered output. */
export async function replayModelProof(proof: ModelProof): Promise<ModelProof> {
  const { proofHash, ...body } = proof;
  if (body.schemaVersion !== MODEL_PROOF_VERSION) throw new Error("factory_replay_version_unknown");
  requireFields(body, currentFields);
  if (digest(body.schemaVersion, body) !== proofHash) throw new Error("factory_replay_hash_mismatch");
  let index = 0;
  const rebuilt = await runModelFactory({ ...proof.input, complete: async request => {
    const recorded = proof.transcript[index++];
    if (!recorded || canonicalizeJson(recorded.request) !== canonicalizeJson(request)) throw new Error("factory_replay_request_mismatch");
    if (recorded.kind === "FAILED") throw new Error(recorded.code);
    return structuredClone(recorded.response);
  } });
  if (index !== proof.transcript.length || canonicalizeJson(rebuilt) !== canonicalizeJson(proof)) throw new Error("factory_replay_output_mismatch");
  return rebuilt;
}
