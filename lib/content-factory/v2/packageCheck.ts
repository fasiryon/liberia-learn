/**
 * LiberiaLearn Package Contract v2 - post-generation check and its evidence runner (work order steps 2-3; T1
 * implementation of the CoS-owned specification artifacts/v4-coordination/COS-PACKAGE-CONTRACT-V2-20261110.md §2.0,
 * §2.1, §2.2, §5).
 *
 * runPackageV2 is the only producer of package evidence. It runs the authoring executors (through runFactory), then the
 * blind solver on the learner projection of the keyed items, then the rubric reviewer on each rubric item, and records
 * every step in a hash-chained run log bound to the blueprint and to a run id. The evidence object is issued through a
 * module-private registry (the same pattern as the paid-call gate): a caller cannot construct, copy or edit evidence
 * that checkPackageV2 will accept (step-2 audit P1-1). Actor families come from the run log, are normalised, must be
 * non-empty and must name a registered provider family (P1-2).
 *
 * checkPackageV2 runs on a GENERATED package: the plan rules (validatePackagePlan), the legacy checkPackage (its report
 * is unchanged because committed drafts embed it), and the content rules:
 *   AR-FINISHED-CONTENT  placeholder / instruction patterns after NFKC, zero-width and entity normalisation; floors;
 *   AR-ANSWERABLE        every keyed item reproduced by an independent blind solver; every rubric item reviewed by an
 *                        independent rubric reviewer (all §5.1 checks PASS) against the item's typed model answer;
 *   AR-KEY-PRESERVED     every key equal to the key first returned by its author in this run;
 *   AR-RUBRIC-PRESENT    analytic rubric (criteria x levels with descriptors) and a model answer per rubric item;
 *   A2 / A9              classwork explanation and per-wrong-option feedback text; governed signals; teacher documents
 *                        cover every keyed and rubric item, a marking guide and misconception support;
 *   declared fields      maxPoints (generated form points) and safety text; keyed minimum (declared or profile);
 *   A10                  issued evidence for this run and blueprint; intact run log; human review PENDING.
 * It never repairs or downgrades: every gap is a problem, and any problem is REVISION_REQUIRED. It is not an approval.
 */
import { createHash } from "crypto";
import { z } from "zod";
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { assertLearnerSafe, projectItemForLearner, protectedStrings } from "@/lib/assessment/v2/projection";
import { scoreResponse } from "@/lib/assessment/v2/scoring";
import type { LearnerResponse } from "@/lib/assessment/v2/itemTypes";
import type { AssessmentItemV2, ProtectedScoringSpec, Rubric, ScoringKey } from "@/lib/assessment/v2/types";
import type { AgentIdentity } from "@/lib/curriculum/excellence/instructionalReviewer";
import { blueprintRef, digest, FACTORY_ROLES, parseBlueprint, type BlueprintRef, type FactoryRole, type UnitBlueprint } from "./blueprint";
import { runFactory } from "./manager";
import { COMPONENT_IDS, INSTRUCTIONAL_PROFILES, PACKAGE_CONTRACT_VERSION, POST_CHECK_ENFORCED, governedSignalsFor, profileFor, validatePackagePlan,
  type ComponentId, type ComponentState, type ContentFloors, type DraftSignalPolicy } from "./packageContract";
import { checkPackage } from "./quality";
import type { FactoryArtifact, FactoryExecutors, FactoryResult, ResourceDraft } from "./types";

export const PACKAGE_CHECK_V2_VERSION = "liberialearn-package-check/2.0.0" as const;
export const PACKAGE_RUN_VERSION = "liberialearn-package-run/1.0.0" as const;
/** Contract §5.1, one verdict per check; calibration is checked at the top level and at the lowest level. */
export const RUBRIC_REVIEW_CHECKS = ["ALIGNMENT", "CRITERIA_OBSERVABLE", "TOP_LEVEL_CALIBRATION", "LOW_LEVEL_CALIBRATION", "TAUGHT_ONLY", "PROFILE_FIT"] as const;
export type RubricReviewCheck = (typeof RUBRIC_REVIEW_CHECKS)[number];
export type RubricVerdict = Readonly<Record<RubricReviewCheck, "PASS" | "REVISE">>;

type RunActor = Readonly<{ kind: AgentIdentity["kind"]; agentId: string; family: string }>;
export type RunEntry = Readonly<{ sequence: number; runId: string; blueprint: BlueprintRef; kind: "AUTHOR" | "SOLVER" | "RUBRIC_REVIEWER";
  role: string; actor: RunActor; inputHash: string; outputHashes: readonly string[]; previousHash: string | null; entryHash: string }>;
type SolverResponse = Readonly<{ itemId: string; itemVersion: string; response: LearnerResponse }>;
/** The reviewer's output as recorded: the parsed structured review, or `null` when it was absent or malformed. */
type RubricReview = Readonly<{ itemId: string; itemVersion: string; modelAnswerSha256: string; review: StructuredRubricReview | null }>;

/** Opaque: only runPackageV2 issues evidence that checkPackageV2 accepts. Deep-frozen. */
export type PackageEvidence = Readonly<{
  runId: string;
  blueprint: BlueprintRef;
  log: readonly RunEntry[];
  /** Key hashes first returned by each item's author in this run (AR-KEY-PRESERVED). Committed in the AUTHOR entry. */
  authoredKeys: readonly Readonly<{ itemId: string; itemVersion: string; keySha256: string }>[];
  solverResponses: readonly SolverResponse[];
  rubricReviews: readonly RubricReview[];
  /** Draft (unreviewed) signal policies this run was given explicitly; the check must be called with the same set. */
  draftPolicyIds: readonly string[];
  /** Human review never happens inside the factory. */
  humanReview: "PENDING";
}>;

export type PackageCheckV2 = Readonly<{
  contractVersion: typeof PACKAGE_CONTRACT_VERSION;
  checkVersion: typeof PACKAGE_CHECK_V2_VERSION;
  runId: string;
  profileId: string | null;
  status: "PASS" | "REVISION_REQUIRED";
  problems: readonly string[];
  components: Readonly<Record<ComponentId, ComponentState>>;
  counts: Readonly<{ artifacts: number; keyedSolved: number; rubricReviewed: number }>;
  /** Draft (unreviewed) signal policies applied for this profile. Non-empty -> never live-eligible. */
  draftPolicies: readonly string[];
  /** Replay identity of (blueprint, artifacts, evidence, result). */
  packageHash: string;
  humanReview: "PENDING";
  isLearningEvidence: false;
}>;

// ─── issued evidence (module-private; nothing exported issues) ───────────────────────────────────────────────────────
const issuedEvidence = new WeakSet<object>();
const freezeDeep = <T>(value: T): T => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.values(value as object).forEach(freezeDeep); Object.freeze(value); }
  return value;
};

export const authoredKeyHash = (key: ScoringKey): string => digest("factory-authored-key/1.0.0", key);
const keyCommitment = (k: { itemId: string; itemVersion: string; keySha256: string }) => digest("factory-authored-key-commitment/1.0.0", k);
const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** Registered provider families (PINNED_MODELS), normalised. An actor family outside this set is never independent. */
export const normaliseFamily = (family: string | null | undefined): string => (family ?? "").normalize("NFKC").trim().toLowerCase();
const REGISTERED_FAMILIES: ReadonlySet<string> = new Set(Object.values(PINNED_MODELS).map((m) => normaliseFamily(m.family)));
const registered = (family: string) => family.length > 0 && REGISTERED_FAMILIES.has(family);

// ─── blind inputs (recomputed by the check from the artifacts) ───────────────────────────────────────────────────────
type Pair = { artifact: FactoryArtifact; item: AssessmentItemV2; spec: ProtectedScoringSpec | undefined };
export const pairsOf = (artifacts: readonly FactoryArtifact[]): Pair[] => artifacts.flatMap((artifact) => artifact.payload.kind === "ASSESSMENT"
  ? artifact.payload.items.map((item) => ({ artifact, item, spec: (artifact.payload.kind === "ASSESSMENT" ? artifact.payload.specs : []).find((s) => s.itemId === item.itemId && s.itemVersion === item.version) }))
  : []);
/** Item ids are made of these characters; an id is "listed" only as a whole token (Atlas P2-1). */
const ID_CHAR = /[A-Za-z0-9_-]/;
export function listsExactId(text: string, id: string): boolean {
  for (let at = text.indexOf(id); at !== -1; at = text.indexOf(id, at + 1)) {
    const before = at === 0 ? "" : text[at - 1];
    const after = text[at + id.length] ?? "";
    if (!ID_CHAR.test(before) && !ID_CHAR.test(after)) return true;
  }
  return false;
}
export type SecondMarkerEntry = Readonly<{ resourceId: string; itemId: string; itemVersion: string; tolerancePoints: number | null }>;
/**
 * The second-marker manifest as data (Atlas P2-1): every human-scored item whose PROTECTED spec carries the
 * second-marker flag, identified by exact itemId and the itemVersion its assessment form references.
 */
export function secondMarkerManifest(artifacts: readonly FactoryArtifact[]): SecondMarkerEntry[] {
  return artifacts.flatMap((artifact) => {
    if (artifact.payload.kind !== "ASSESSMENT") return [];
    const { form, specs } = artifact.payload;
    return form.items.flatMap((ref) => {
      const spec = specs.find((s) => s.itemId === ref.itemId && s.itemVersion === ref.itemVersion);
      if (!spec || spec.marking?.secondMarker !== "REQUIRED_QUALIFIED_HUMAN") return [];
      return [{ resourceId: artifact.id, itemId: ref.itemId, itemVersion: ref.itemVersion, tolerancePoints: spec.marking.tolerancePoints ?? null }];
    });
  });
}
/** The teacher-guide "Second marker" section rendered from the manifest data, never hand-typed ids. */
export function renderSecondMarkerSection(manifest: readonly SecondMarkerEntry[]): { heading: string; text: string } {
  const lines = manifest.map((m) => `- ${m.itemId} (version ${m.itemVersion})${m.tolerancePoints === null ? "" : `, tolerance ${m.tolerancePoints} point(s)`}`);
  return { heading: "Second marker", text: ["A second qualified teacher independently marks each item below. Differences above the tolerance require reconciliation; nothing is published automatically.", ...lines].join(" ") };
}
const isKeyed = (spec: ProtectedScoringSpec) => spec.key.kind !== "RUBRIC" && !(spec.key.kind === "SHORT_CONSTRUCTED" && spec.key.autoScore === "HUMAN_ONLY");
const pointsOf = (artifact: FactoryArtifact, itemId: string) => artifact.payload.kind === "ASSESSMENT" ? artifact.payload.form.items.find((r) => r.itemId === itemId)?.points ?? 0 : 0;

/** What the blind solver sees: the learner projection of every keyed item, nothing protected. */
export function blindSolverInput(artifacts: readonly FactoryArtifact[]) {
  const pairs = pairsOf(artifacts).filter(({ spec }) => spec && isKeyed(spec));
  const input = { items: pairs.map(({ artifact, item }) => projectItemForLearner(item, { attemptId: "package-v2-blind-solver", points: pointsOf(artifact, item.itemId), independent: true })) };
  assertLearnerSafe(input, protectedStrings(pairs.map((p) => p.item), pairs.flatMap((p) => p.spec ? [p.spec] : [])));
  return input;
}
/** What the rubric reviewer sees for one item (§5.2): objectives, the learner item, the rubric and the model answer; no author rationale. */
/** Author-side fields never shown to the reviewer as "taught" content (Atlas P2-3: no author rationale). */
const NOT_TAUGHT_PATH = /rationale|authorNote|author_note|internal|review|provenance|hash/i;
const MAX_TAUGHT_EXCERPTS = 120;
/**
 * Atlas P2-3: what the generated lesson actually taught for this item's objectives, as hash-bound excerpts. Only LESSON
 * resources whose planned objectives overlap the item's; author rationale and bookkeeping fields are excluded.
 */
function taughtExcerpts(blueprint: UnitBlueprint, artifacts: readonly FactoryArtifact[], item: AssessmentItemV2) {
  const lessons = artifacts.filter((a) => { const plan = blueprint.resources.find((r) => r.id === a.id);
    return plan?.kind === "LESSON" && plan.objectiveIds.some((o) => item.objectiveIds.includes(o)); });
  return lessons.flatMap((a) => strings(a.payload, "", []).filter((s) => !NOT_TAUGHT_PATH.test(s.path) && normaliseContent(s.text).trim().length >= 20)
    .map((s) => ({ excerptId: `${a.id}:${s.path}`, sha256: sha256(s.text), text: s.text }))).slice(0, MAX_TAUGHT_EXCERPTS);
}

export function rubricReviewInput(blueprint: UnitBlueprint, artifacts: readonly FactoryArtifact[], artifact: FactoryArtifact, item: AssessmentItemV2, spec: ProtectedScoringSpec) {
  if (spec.key.kind !== "RUBRIC") throw new Error("package_rubric_review_requires_rubric_item");
  return { objectives: blueprint.objectives.filter((o) => item.objectiveIds.includes(o.id)).map((o) => ({ id: o.id, statement: o.statement })),
    grade: blueprint.grade, subject: blueprint.subject,
    item: projectItemForLearner(item, { attemptId: "package-v2-rubric-review", points: pointsOf(artifact, item.itemId), independent: true }),
    rubric: spec.key.rubric, modelAnswer: spec.modelAnswer ?? null, taught: taughtExcerpts(blueprint, artifacts, item) };
}
export type RubricReviewInput = ReturnType<typeof rubricReviewInput>;

/**
 * Atlas P2-2/P2-3: the problems with one item's recorded review evidence (empty = substantiated). Absent or malformed
 * output; a review bound to another item; criterion scores that do not cover exactly the rubric's criteria at real
 * levels; a calibration PASS its own scores contradict (top level for the model answer, lowest for the weak answer);
 * a TAUGHT_ONLY PASS citing no excerpt, or one that was not in the review input.
 */
export function rubricEvidenceProblems(item: AssessmentItemV2, rubric: Rubric, taught: readonly { excerptId: string; sha256: string }[],
  review: StructuredRubricReview | null): string[] {
  const id = item.itemId;
  if (!review) return [`rubric_review_malformed:${id}`];
  if (review.itemId !== item.itemId || review.itemVersion !== item.version) return [`rubric_review_item_mismatch:${id}`];
  const problems: string[] = [];
  const levels = new Map(rubric.criteria.map((c) => [c.criterionId, c.levels.map((l) => l.points)]));
  const valid = (scores: readonly { criterionId: string; points: number }[]) => scores.length === levels.size &&
    new Set(scores.map((s) => s.criterionId)).size === scores.length && scores.every((s) => levels.get(s.criterionId)?.includes(s.points));
  const { modelAnswer, weakAnswer } = review.calibration;
  if (!valid(modelAnswer.criterionScores) || !valid(weakAnswer.criterionScores)) problems.push(`rubric_review_calibration_invalid:${id}`);
  else {
    const all = (scores: readonly { criterionId: string; points: number }[], pick: (p: number[]) => number) =>
      scores.every((s) => s.points === pick(levels.get(s.criterionId)!));
    if (review.checks.TOP_LEVEL_CALIBRATION.verdict === "PASS" && !all(modelAnswer.criterionScores, (p) => Math.max(...p)))
      problems.push(`rubric_review_calibration_contradicts:${id}:TOP_LEVEL_CALIBRATION`);
    if (review.checks.LOW_LEVEL_CALIBRATION.verdict === "PASS" && !all(weakAnswer.criterionScores, (p) => Math.min(...p)))
      problems.push(`rubric_review_calibration_contradicts:${id}:LOW_LEVEL_CALIBRATION`);
  }
  if (review.checks.TAUGHT_ONLY.verdict === "PASS") {
    const known = new Set(taught.map((t) => `${t.excerptId}\u0000${t.sha256}`));
    if (!review.taughtEvidence.length || !review.taughtEvidence.every((e) => known.has(`${e.excerptId}\u0000${e.sha256}`)))
      problems.push(`rubric_review_taught_evidence_missing:${id}`);
  }
  return problems;
}

// ─── runner ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const responseSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("BLANK") }),
  z.strictObject({ kind: z.literal("SINGLE_SELECT"), optionId: z.string().min(1) }),
  z.strictObject({ kind: z.literal("MULTI_SELECT"), optionIds: z.array(z.string().min(1)) }),
  z.strictObject({ kind: z.literal("NUMERIC"), value: z.string(), unit: z.string().nullable() }),
  z.strictObject({ kind: z.literal("ORDERING"), order: z.array(z.string().min(1)) }),
  z.strictObject({ kind: z.literal("MATCHING"), pairs: z.array(z.strictObject({ leftId: z.string().min(1), rightId: z.string().min(1) })) }),
  z.strictObject({ kind: z.literal("TEXT"), text: z.string().max(16000) }),
]);
const solverOutputSchema = z.array(z.strictObject({ itemId: z.string().min(1), itemVersion: z.string().min(1), response: responseSchema })).max(500);
// Atlas P2-2: the rubric review is structured evidence (prompt factory.v2.rubric-reviewer 1.1.0), item-bound, with a
// reason per check (§5.2) and observable calibration (§5.1). Anything else is malformed and recorded as such.
const reasonText = z.string().trim().min(20).max(2000);
const criterionScores = z.array(z.strictObject({ criterionId: z.string().min(1), points: z.number().finite() })).min(1).max(50);
const reviewSchema = z.strictObject({
  itemId: z.string().min(1), itemVersion: z.string().min(1),
  checks: z.strictObject(Object.fromEntries(RUBRIC_REVIEW_CHECKS.map((c) => [c, z.strictObject({ verdict: z.enum(["PASS", "REVISE"]), reason: reasonText })])) as z.ZodRawShape),
  calibration: z.strictObject({
    modelAnswer: z.strictObject({ criterionScores }),
    weakAnswer: z.strictObject({ text: z.string().trim().min(20).max(4000), criterionScores }),
  }),
  taughtEvidence: z.array(z.strictObject({ excerptId: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) })).max(50),
});
export type StructuredRubricReview = Readonly<{ itemId: string; itemVersion: string;
  checks: Readonly<Record<RubricReviewCheck, Readonly<{ verdict: "PASS" | "REVISE"; reason: string }>>>;
  calibration: Readonly<{ modelAnswer: Readonly<{ criterionScores: readonly Readonly<{ criterionId: string; points: number }>[] }>;
    weakAnswer: Readonly<{ text: string; criterionScores: readonly Readonly<{ criterionId: string; points: number }>[] }> }>;
  taughtEvidence: readonly Readonly<{ excerptId: string; sha256: string }>[] }>;

export type PackageRunInput = {
  blueprint: unknown;
  /** Distinct per run; binds the evidence to this run (two runs of one blueprint are different evidence). */
  runId: string;
  executors: FactoryExecutors;
  /** Every authoring role that owns a resource needs an actor with a registered provider family. */
  actors: Partial<Record<FactoryRole, AgentIdentity>>;
  solver: { actor: AgentIdentity; solve: (input: ReturnType<typeof blindSolverInput>) => Promise<unknown> };
  rubricReviewer: { actor: AgentIdentity; review: (input: ReturnType<typeof rubricReviewInput>) => Promise<unknown> };
  maxAttempts?: number;
  maxAttemptsByRole?: Partial<Record<FactoryRole, number>>;
  /** Draft signal policies for a keyless proof only; recorded in the evidence and the report; never live. */
  draftPolicies?: readonly DraftSignalPolicy[];
};

export async function runPackageV2(input: PackageRunInput): Promise<{ result: FactoryResult; evidence: PackageEvidence; check: PackageCheckV2 }> {
  const blueprint = parseBlueprint(input.blueprint);
  if (!/^[A-Za-z0-9._:-]{8,200}$/.test(input.runId)) throw new Error("package_run_id_invalid");
  // Pre-check before any executor. This runner always post-checks, so the declared fields that need content are
  // enforced there instead of refused here.
  const plan = validatePackagePlan(blueprint);
  const blocking = plan.problems.filter((p) => !POST_CHECK_ENFORCED.some((rule) => rule.test(p)));
  if (blocking.length) throw new Error(`factory_plan_invalid:${blocking.join(",")}`);
  const authoringRoles = [...new Set(blueprint.resources.map((r) => r.role))];
  const actorOf = (identity: AgentIdentity | undefined, what: string): RunActor => {
    const family = normaliseFamily(identity?.modelFamily);
    if (!identity || !registered(family) || !identity.agentId?.trim()) throw new Error(`package_actor_family_unregistered:${what}`);
    return { kind: identity.kind, agentId: identity.agentId, family };
  };
  const authors = Object.fromEntries(authoringRoles.map((role) => [role, actorOf(input.actors[role], role)])) as Record<string, RunActor>;
  const solverActor = actorOf(input.solver.actor, "SOLVER"), reviewerActor = actorOf(input.rubricReviewer.actor, "RUBRIC_REVIEWER");

  // Record each key the first time its author returns it (AR-KEY-PRESERVED across attempts).
  const firstKeys = new Map<string, string>();
  const wrapped = Object.fromEntries(FACTORY_ROLES.map((role) => [role, async (task: Parameters<FactoryExecutors[FactoryRole]>[0]): Promise<ResourceDraft[]> => {
    const drafts = await input.executors[role](task);
    for (const draft of drafts) if (draft?.payload?.kind === "ASSESSMENT") for (const spec of draft.payload.specs ?? []) {
      const id = `${spec.itemId}@${spec.itemVersion}`;
      if (!firstKeys.has(id)) firstKeys.set(id, authoredKeyHash(spec.key));
    }
    return drafts;
  }])) as FactoryExecutors;
  const actors = Object.fromEntries(FACTORY_ROLES.map((role) => [role, input.actors[role] ?? { kind: "AUTOMATED" as const, agentId: `package-run:${role}`, modelFamily: null, sessionId: role }]));
  const result = await runFactory({ blueprint, executors: wrapped, actors, authoringOnly: true, appendAudit: async () => {}, maxAttempts: input.maxAttempts ?? 1, maxAttemptsByRole: input.maxAttemptsByRole });
  const artifacts = result.artifacts;

  const ref = blueprintRef(blueprint);
  const log: RunEntry[] = [];
  const append = (entry: Omit<RunEntry, "sequence" | "runId" | "blueprint" | "previousHash" | "entryHash">) => {
    const payload = { ...entry, sequence: log.length + 1, runId: input.runId, blueprint: ref, previousHash: log.at(-1)?.entryHash ?? null };
    log.push({ ...payload, entryHash: digest(PACKAGE_RUN_VERSION, payload) });
  };
  const authoredKeys = pairsOf(artifacts).flatMap(({ item }) => { const keySha256 = firstKeys.get(`${item.itemId}@${item.version}`);
    return keySha256 ? [{ itemId: item.itemId, itemVersion: item.version, keySha256 }] : []; });
  for (const artifact of artifacts) {
    const step = result.events.filter((e) => e.role === artifact.role && e.status === "SUCCEEDED" && e.outputHashes.includes(artifact.contentHash)).at(-1);
    append({ kind: "AUTHOR", role: artifact.role, actor: authors[artifact.role], inputHash: step?.inputHash ?? "0".repeat(64),
      outputHashes: [artifact.contentHash, ...authoredKeys.filter((k) => pairsOf([artifact]).some(({ item }) => item.itemId === k.itemId && item.version === k.itemVersion)).map(keyCommitment)] });
  }
  const solverInput = blindSolverInput(artifacts);
  const solverResponses = solverInput.items.length ? solverOutputSchema.parse(await input.solver.solve(structuredClone(solverInput))) as SolverResponse[] : [];
  append({ kind: "SOLVER", role: "BLIND_SOLVER", actor: solverActor, inputHash: digest("package-v2-solver-input", solverInput), outputHashes: [digest("package-v2-solver-output", solverResponses)] });
  const rubricReviews: RubricReview[] = [];
  for (const { artifact, item, spec } of pairsOf(artifacts)) {
    if (spec?.key.kind !== "RUBRIC") continue;
    const reviewInput = rubricReviewInput(blueprint, artifacts, artifact, item, spec);
    const parsed = reviewSchema.safeParse(await input.rubricReviewer.review(structuredClone(reviewInput)));
    // Malformed or absent evidence is recorded (and refused by the post-check), never coerced into a PASS.
    const review = { itemId: item.itemId, itemVersion: item.version, modelAnswerSha256: sha256(spec.modelAnswer ?? ""),
      // The strict schema requires every check key at runtime; the ZodRawShape cast only loses that in the static type.
      review: parsed.success ? parsed.data as unknown as StructuredRubricReview : null };
    rubricReviews.push(review);
    append({ kind: "RUBRIC_REVIEWER", role: "RUBRIC_REVIEWER", actor: reviewerActor, inputHash: digest("package-v2-rubric-input", reviewInput), outputHashes: [digest("package-v2-rubric-review", review)] });
  }
  const draftPolicyIds = [...new Set((input.draftPolicies ?? []).map((p) => p.id))].sort();
  const evidence = freezeDeep({ runId: input.runId, blueprint: ref, log, authoredKeys, solverResponses, rubricReviews, draftPolicyIds, humanReview: "PENDING" as const });
  issuedEvidence.add(evidence);
  return { result, evidence, check: checkPackageV2(blueprint, artifacts, evidence, { runId: input.runId, draftPolicies: input.draftPolicies ?? [] }) };
}

// ─── content normalisation and patterns (audit P2-a) ─────────────────────────────────────────────────────────────────
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** NFKC, zero-width and soft-hyphen removal, HTML entity decoding; applied before every scan and floor. */
export function normaliseContent(text: string): string {
  return text.normalize("NFKC").replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m)
    .normalize("NFKC");
}
const COUNT = "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|a few|a couple of|several|some|more|many|extra)";
/** Placeholder patterns: refused in every field, learner- or teacher-facing. Case-insensitive. */
const PLACEHOLDER = [/\btodo\b/i, /\btbd\b/i, /\bfixme\b/i, /lorem ipsum/i, /\{\{[^}]*\}\}/, /<!--/,
  /\[\s*(?:insert|add|your|todo|tbd|placeholder|fill)[^\]]*\]/i, /<\s*(?:insert|placeholder)[^>]*>/i, /\binsert (?:here|text|content|question|answer|image|diagram)\b/i, /\bplaceholder\b/i];
/** Instruction-in-place-of-content patterns: refused in learner-facing fields (contract §2.0). Case-insensitive. */
const INSTRUCTION = [/\bteachers? (?:should|must|will need to)\b/i,
  new RegExp(`\\b(?:create|write|make|generate|add|include|develop|design)\\s+${COUNT}(?:\\s+more)?\\s+(?:new\\s+|similar\\s+|practice\\s+)?(?:questions|items|problems|exercises|examples|tasks)\\b`, "i"), /^\s*e\.g\.?(?:\s|$)/i];
/** A profile-less plan is already refused; its floors are the strictest the registry defines. */
const strictestFloors = (): ContentFloors => {
  const keys = ["ITEM_PROMPT", "EXPLANATION", "MODEL_ANSWER", "DOCUMENT_SECTION"] as const;
  return Object.fromEntries(keys.map((k) => [k, Math.max(...INSTRUCTIONAL_PROFILES.map((p) => p.contentFloors[k]))])) as ContentFloors;
};

const COMPONENT_KINDS: Readonly<Partial<Record<ComponentId, readonly string[]>>> = Object.freeze({ LESSON: ["LESSON"], CLASSWORK: ["CLASSWORK"], QUIZ: ["QUIZ"],
  HOMEWORK: ["HOMEWORK"], RETENTION_REVIEW: ["RETENTION"], TRANSFER_TASK: ["TRANSFER"], EXTENSION: ["EXTENSION"], TEACHER_RESOURCES: ["TEACHER_GUIDE", "ANSWER_KEY", "RUBRIC"] });

function strings(value: unknown, path: string, out: { path: string; text: string }[]): typeof out {
  if (typeof value === "string") out.push({ path, text: value });
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) strings(v, path ? `${path}.${k}` : k, out);
  return out;
}

// ─── the check ───────────────────────────────────────────────────────────────────────────────────────────────────────
export function checkPackageV2(blueprintInput: UnitBlueprint, artifacts: readonly FactoryArtifact[], evidence: PackageEvidence, expected: { runId: string; draftPolicies?: readonly DraftSignalPolicy[] }): PackageCheckV2 {
  const blueprint = parseBlueprint(blueprintInput);
  const plan = validatePackagePlan(blueprint);
  // A malformed artifact can make the legacy checker throw; that is a refusal recorded as a problem, never a crash
  // that skips the remaining rules (3c diagnosis of the P2-c case).
  let legacyFailures: string[];
  try { legacyFailures = checkPackage(blueprint, artifacts).failures; }
  catch (error) { legacyFailures = [`legacy_check_failed:${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`]; }
  const problems: string[] = [...plan.problems.filter((p) => !POST_CHECK_ENFORCED.some((rule) => rule.test(p))), ...legacyFailures];
  const profile = profileFor(blueprint.grade, blueprint.subject);
  const floors = profile?.contentFloors ?? strictestFloors();
  const draftPolicies = expected.draftPolicies ?? [];
  const governed = governedSignalsFor(profile?.id ?? null, draftPolicies);
  const appliedDrafts = draftPolicies.filter((p) => p.status === "DRAFT" && p.profileId === profile?.id).map((p) => p.id).sort();
  const planOf = (a: FactoryArtifact) => blueprint.resources.find((r) => r.id === a.id);
  const ofKind = (kind: string) => artifacts.filter((a) => planOf(a)?.kind === kind);
  const documentsOf = (kind: string) => ofKind(kind).flatMap((a) => a.payload.kind === "DOCUMENT" ? [a.payload] : []);
  const pairs = pairsOf(artifacts);

  // A10 / P1-1: only evidence issued by runPackageV2 for THIS run and THIS blueprint counts.
  const issued = !!evidence && typeof evidence === "object" && issuedEvidence.has(evidence);
  const ref = blueprintRef(blueprint);
  if (!issued) problems.push("evidence_not_issued");
  if (issued && JSON.stringify(evidence.draftPolicyIds) !== JSON.stringify([...new Set(draftPolicies.map((p) => p.id))].sort())) problems.push("evidence_draft_policy_mismatch");
  if (evidence?.runId !== expected.runId) problems.push("evidence_run_mismatch");
  if (digest("ref", evidence?.blueprint ?? null) !== digest("ref", ref)) problems.push("evidence_blueprint_mismatch");
  const log = issued ? evidence.log : [];
  const solverResponses = issued ? evidence.solverResponses : [];
  const rubricReviews = issued ? evidence.rubricReviews : [];
  const authoredKeys = issued ? evidence.authoredKeys : [];
  let previous: string | null = null, chainOk = log.length > 0;
  log.forEach((entry, i) => {
    const { entryHash, ...payload } = entry;
    if (entry.sequence !== i + 1 || entry.previousHash !== previous || entry.runId !== expected.runId || digest("ref", entry.blueprint) !== digest("ref", ref) ||
      digest(PACKAGE_RUN_VERSION, payload) !== entryHash) chainOk = false;
    previous = entryHash;
  });
  if (!chainOk) problems.push("receipt_chain_broken");
  const authorEntries = log.filter((e) => e.kind === "AUTHOR");
  for (const a of artifacts) {
    const entry = authorEntries.find((e) => e.outputHashes[0] === a.contentHash);
    if (!entry) problems.push(`artifact_without_receipt:${a.id}`);
    else if (entry.role !== a.role) problems.push(`artifact_role_mismatch:${a.id}`);
  }
  // P1-2: families from the log actors, normalised and registered; an empty or unregistered author family fails.
  const authorFamilies = new Set(authorEntries.map((e) => normaliseFamily(e.actor.family)));
  for (const e of log) if (!registered(normaliseFamily(e.actor.family))) problems.push(`actor_family_unregistered:${e.kind}:${e.role}`);
  if (!authorEntries.length) problems.push("author_family_unknown");
  const solverEntries = log.filter((e) => e.kind === "SOLVER");
  const solverInput = blindSolverInput(artifacts);
  if (solverEntries.length !== 1) problems.push("solver_receipt_missing");
  else {
    const [s] = solverEntries;
    if (s.inputHash !== digest("package-v2-solver-input", solverInput)) problems.push("solver_input_not_blind_projection");
    if (s.outputHashes[0] !== digest("package-v2-solver-output", solverResponses)) problems.push("solver_output_not_committed");
    if (authorFamilies.has(normaliseFamily(s.actor.family))) problems.push("solver_not_independent");
  }
  const reviewerEntries = log.filter((e) => e.kind === "RUBRIC_REVIEWER");

  // AR-FINISHED-CONTENT: patterns on every field after normalisation; floors on normalised text.
  const scan = (artifactId: string, value: unknown, path: string, learner: boolean) => {
    for (const { path: at, text } of strings(value, path, [])) { const clean = normaliseContent(text);
      if (PLACEHOLDER.some((re) => re.test(clean)) || (learner && INSTRUCTION.some((re) => re.test(clean)))) problems.push(`content_not_finished:${artifactId}:${at}`); }
  };
  const floor = (artifactId: string, where: string, text: string | null | undefined, kind: keyof ContentFloors) => {
    if (normaliseContent(text ?? "").trim().length < floors[kind]) problems.push(`content_below_floor:${artifactId}:${where}:${kind}`);
  };
  for (const artifact of artifacts) {
    const p = artifact.payload, resource = planOf(artifact);
    if (p.kind === "LESSON") scan(artifact.id, p.candidate, "candidate", true);
    else if (p.kind === "ACTIVITY") scan(artifact.id, p.definition, "definition", true);
    else if (p.kind === "DOCUMENT") {
      scan(artifact.id, { title: p.title, sections: p.sections, textAlternative: p.textAlternative, keyboardPath: p.keyboardPath, offlineInstructions: p.offlineInstructions }, "", resource?.audience === "LEARNER");
      p.sections.forEach((s, i) => floor(artifact.id, `sections[${i}]`, s.text, "DOCUMENT_SECTION"));
    } else if (p.kind === "ASSESSMENT") scan(artifact.id, { title: p.definition.title }, "definition", true);
    // P2-c: a resource the plan binds items to must be an ASSESSMENT, so the solver, A2 and key checks apply.
    if (resource && ["CLASSWORK", "HOMEWORK", "EXTENSION"].includes(resource.kind) && p.kind !== "ASSESSMENT" &&
      blueprint.assessmentPlan.some((t) => t.resourceId === artifact.id && t.itemIds.length > 0)) problems.push(`item_bound_resource_not_assessment:${artifact.id}`);
  }
  for (const { artifact, item, spec } of pairs) {
    scan(artifact.id, { stimulus: item.stimulus, hints: item.hints, explanation: spec?.explanation ?? null, optionFeedback: spec?.optionFeedback ?? [] }, item.itemId, true);
    scan(artifact.id, { moderationNotes: spec?.moderationNotes ?? [], modelAnswer: spec?.modelAnswer ?? null,
      rubric: spec?.key.kind === "RUBRIC" ? spec.key.rubric.criteria.map((c) => ({ title: c.title, levels: c.levels.map((l) => l.descriptor) })) : [] }, item.itemId, false);
    floor(artifact.id, item.itemId, item.stimulus.prompt, "ITEM_PROMPT");
  }

  // A6 (CoS ruling 3): each transfer item carries at least one of its task's NEW tags (tags no A1-A4 task uses).
  const familiarTags = new Set(blueprint.assessmentPlan.filter((t) => ["LESSON", "CLASSWORK", "QUIZ", "HOMEWORK"].includes(blueprint.resources.find((r) => r.id === t.resourceId)?.kind ?? ""))
    .flatMap((t) => t.contextTags ?? []));
  for (const task of blueprint.assessmentPlan.filter((t) => blueprint.resources.find((r) => r.id === t.resourceId)?.kind === "TRANSFER")) {
    const novel = (task.contextTags ?? []).filter((tag) => !familiarTags.has(tag));
    for (const { item } of pairs.filter((p) => p.artifact.id === task.resourceId && task.itemIds.includes(p.item.itemId)))
      if (!(item.contextTags ?? []).some((tag) => novel.includes(tag))) problems.push(`transfer_item_context_not_new:${item.itemId}`);
  }

  // AR-ANSWERABLE: the blind solver reproduces every keyed item; nothing is left unverifiable.
  let keyedSolved = 0;
  const solved = new Set<string>();
  for (const { item, spec } of pairs) {
    if (!spec || spec.key.kind === "RUBRIC") continue;
    if (!isKeyed(spec)) { problems.push(`item_unverifiable:${item.itemId}`); continue; }
    const answer = solverResponses.find((r) => r.itemId === item.itemId && r.itemVersion === item.version);
    const scored = answer ? scoreResponse(item, spec, answer.response) : null;
    if (!scored || scored.status !== "SCORED" || scored.points !== scored.maxPoints) problems.push(`answer_key_unsolved:${item.itemId}`);
    else { keyedSolved++; solved.add(item.itemId); }
  }
  for (const r of solverResponses) if (!pairs.some(({ item }) => item.itemId === r.itemId && item.version === r.itemVersion)) problems.push(`solver_response_unknown:${r.itemId}`);

  // AR-KEY-PRESERVED: the first key the author returned, committed in that artifact's AUTHOR entry.
  for (const { artifact, item, spec } of pairs) {
    if (!spec) continue;
    const authored = authoredKeys.find((k) => k.itemId === item.itemId && k.itemVersion === item.version);
    if (!authored || !authorEntries.some((e) => e.outputHashes[0] === artifact.contentHash && e.outputHashes.includes(keyCommitment(authored)))) problems.push(`key_provenance_missing:${item.itemId}`);
    else if (authored.keySha256 !== authoredKeyHash(spec.key)) problems.push(`key_changed_since_authoring:${item.itemId}`);
  }

  // AR-RUBRIC-PRESENT, typed model answer (P2-b), independent rubric review (§5.1, §5.2).
  let rubricReviewed = 0;
  for (const { artifact, item, spec } of pairs) {
    if (spec?.key.kind !== "RUBRIC") continue;
    const criteria = spec.key.rubric.criteria;
    const analytic = criteria.length > 0 && criteria.every((c) => c.levels.length >= 2 && new Set(c.levels.map((l) => l.points)).size === c.levels.length &&
      c.levels.every((l) => l.descriptor.trim().length > 0) && new Set(c.levels.map((l) => l.descriptor.trim())).size === c.levels.length);
    if (!analytic) problems.push(`rubric_not_analytic:${item.itemId}`);
    if (!spec.modelAnswer || normaliseContent(spec.modelAnswer).trim().length < floors.MODEL_ANSWER) problems.push(`model_answer_missing:${item.itemId}`);
    const review = rubricReviews.find((r) => r.itemId === item.itemId && r.itemVersion === item.version);
    const entry = review && reviewerEntries.find((e) => e.outputHashes[0] === digest("package-v2-rubric-review", review));
    if (!review || !entry) { problems.push(`rubric_review_missing:${item.itemId}`); continue; }
    const reviewInput = rubricReviewInput(blueprint, artifacts, artifact, item, spec);
    if (entry.inputHash !== digest("package-v2-rubric-input", reviewInput)) problems.push(`rubric_review_input_mismatch:${item.itemId}`);
    if (authorFamilies.has(normaliseFamily(entry.actor.family))) problems.push(`rubric_reviewer_not_independent:${item.itemId}`);
    if (review.modelAnswerSha256 !== sha256(spec.modelAnswer ?? "")) problems.push(`rubric_review_model_answer_mismatch:${item.itemId}`);
    // Atlas P2-2/P2-3: the evidence itself is checked; a verdict string alone never passes.
    const evidenceProblems = rubricEvidenceProblems(item, spec.key.rubric, reviewInput.taught, review.review);
    problems.push(...evidenceProblems);
    const structured = review.review;
    const revised = structured ? RUBRIC_REVIEW_CHECKS.filter((c) => structured.checks[c].verdict !== "PASS") : [...RUBRIC_REVIEW_CHECKS];
    if (structured) for (const c of revised) problems.push(`rubric_review_revise:${item.itemId}:${c}`);
    if (!revised.length && !evidenceProblems.length) rubricReviewed++;
  }

  // A2 classwork feedback; governed signals (A9).
  const classworkIds = new Set(ofKind("CLASSWORK").map((a) => a.id));
  for (const { artifact, item, spec } of pairs) {
    if (!spec) continue;
    for (const signal of spec.misconceptionSignals) if (!governed.has(signal.misconceptionId)) problems.push(`misconception_signal_ungoverned:${item.itemId}:${signal.misconceptionId}`);
    if (!classworkIds.has(artifact.id)) continue;
    if (!spec.explanation || item.feedbackPolicy.explanation === "NEVER" || item.feedbackPolicy.correctAnswer === "NEVER") problems.push(`classwork_feedback_missing:${item.itemId}`);
    else floor(artifact.id, item.itemId, spec.explanation, "EXPLANATION");
    const correct = spec.key.kind === "SINGLE_SELECT" ? [spec.key.correctOptionId] : spec.key.kind === "MULTI_SELECT" ? spec.key.correctOptionIds : null;
    if (correct) for (const option of item.stimulus.options) {
      if (correct.includes(option.optionId)) continue;
      const entry = (spec.optionFeedback ?? []).find((f) => f.optionId === option.optionId);
      if (!entry) problems.push(`classwork_option_feedback_missing:${item.itemId}:${option.optionId}`);
      else floor(artifact.id, `${item.itemId}:${option.optionId}`, entry.text, "EXPLANATION");
    }
  }
  for (const m of blueprint.misconceptions) if (!governed.has(m.id)) problems.push(`misconception_ungoverned:${m.id}`);

  // A9 teacher resources.
  const headings = (kind: string) => new Set(documentsOf(kind).flatMap((d) => d.sections.map((s) => s.heading.trim())));
  const answerKey = headings("ANSWER_KEY"), rubricDoc = headings("RUBRIC");
  for (const { item, spec } of pairs) {
    if (!spec) continue;
    if (spec.key.kind === "RUBRIC") { if (!rubricDoc.has(item.itemId)) problems.push(`rubric_document_entry_missing:${item.itemId}`); }
    else if (!answerKey.has(item.itemId)) problems.push(`answer_key_entry_missing:${item.itemId}`);
  }
  const guide = documentsOf("TEACHER_GUIDE");
  if (!guide.some((d) => d.sections.some((s) => /marking/i.test(s.heading)))) problems.push("marking_guide_missing");
  const guideText = guide.flatMap((d) => d.sections.map((s) => `${s.heading} ${s.text}`)).join("\n");
  for (const m of blueprint.misconceptions) if (!guideText.includes(m.id)) problems.push(`misconception_support_missing:${m.id}`);

  // Keyed minimum: the declared minimum or, if none is declared, the profile's (P2-d); never vacuous.
  const required = blueprint.packageRequirements;
  const core = new Set(artifacts.filter((a) => ["QUIZ", "HOMEWORK", "RETENTION", "SUMMATIVE"].includes(planOf(a)?.kind ?? "")).map((a) => a.id));
  const solvedOnCore = pairs.filter(({ artifact, item }) => core.has(artifact.id) && solved.has(item.itemId)).length;
  const keyedMin = Math.max(required?.answerValidation.keyedItemsMin ?? 0, profile?.minItems.KEYED_SOLVED ?? 1, 1);
  if (solvedOnCore < keyedMin) problems.push(`keyed_items_solved_below_min:${solvedOnCore}<${keyedMin}`);
  if (required) {
    for (const a of required.assessments) {
      if (a.maxPoints === undefined) continue;
      const artifact = artifacts.find((x) => x.id === a.resourceId);
      const points = artifact?.payload.kind === "ASSESSMENT" ? artifact.payload.form.items.reduce((n, r) => n + r.points, 0) : 0;
      if (points !== a.maxPoints) problems.push(`requirement_max_points_mismatch:${a.id}:${points}!=${a.maxPoints}`);
    }
    // AR-SECOND-MARKER (CoS ruling 4): each human-scored item of a second-marker assessment carries the protected marking
    // flag with the declared tolerance, and the teacher guide's "Second marker" section (the A9 manifest) lists it.
    const secondMarkerText = guide.flatMap((d) => d.sections.filter((s) => /second marker/i.test(s.heading)).map((s) => s.text)).join("\n");
    for (const a of required.assessments.filter((x) => x.secondMarkerRequired)) {
      for (const { item, spec } of pairs.filter((p) => p.artifact.id === a.resourceId)) {
        if (!spec || !(spec.key.kind === "RUBRIC" || (spec.key.kind === "SHORT_CONSTRUCTED" && spec.key.autoScore === "HUMAN_ONLY"))) continue;
        if (spec.marking?.secondMarker !== "REQUIRED_QUALIFIED_HUMAN" || spec.marking.autoPublish !== false) problems.push(`second_marker_flag_missing:${item.itemId}`);
        else if (a.tolerancePoints !== undefined && spec.marking.tolerancePoints !== a.tolerancePoints) problems.push(`second_marker_tolerance_mismatch:${item.itemId}:${spec.marking.tolerancePoints}!=${a.tolerancePoints}`);
        if (!listsExactId(secondMarkerText, item.itemId)) problems.push(`second_marker_manifest_missing:${item.itemId}`);
      }
    }
    const normal = (text: string) => normaliseContent(text).toLowerCase().replace(/\s+/g, " ").trim();
    const lessonText = normal(ofKind("LESSON").map((a) => strings(a.payload, "", []).map((s) => s.text).join(" ")).join(" "));
    const teacherText = normal(guideText);
    required.safety.forEach((statement, i) => {
      if (!lessonText.includes(normal(statement))) problems.push(`safety_content_missing:LESSON:${i}`);
      if (!teacherText.includes(normal(statement))) problems.push(`safety_content_missing:TEACHER_GUIDE:${i}`);
    });
  }
  if (evidence?.humanReview !== "PENDING") problems.push("human_review_not_pending");

  const unique = [...new Set(problems)];
  const components = { ...plan.components } as Record<ComponentId, ComponentState>;
  for (const id of COMPONENT_IDS) {
    const kinds = COMPONENT_KINDS[id];
    if (kinds && components[id] === "PRESENT" && kinds.some((k) => blueprint.resources.some((r) => r.kind === k) && !ofKind(k).length)) components[id] = "MISSING";
  }
  const a10 = /^(evidence_|solver_|answer_key_unsolved|item_unverifiable|key_|keyed_items|rubric_review|rubric_reviewer|receipt_chain|artifact_without_receipt|artifact_role|actor_family|author_family|human_review)/;
  components.QUALITY_AND_PROVENANCE = unique.some((p) => a10.test(p)) ? "MISSING" : "PRESENT";
  if (unique.some((p) => /^(answer_key_entry|rubric_document_entry|marking_guide|misconception_support|model_answer|rubric_not_analytic)/.test(p))) components.TEACHER_RESOURCES = "MISSING";

  const body = { contractVersion: PACKAGE_CONTRACT_VERSION, checkVersion: PACKAGE_CHECK_V2_VERSION, runId: expected.runId, profileId: profile?.id ?? null,
    status: unique.length ? "REVISION_REQUIRED" as const : "PASS" as const, problems: unique, components,
    counts: { artifacts: artifacts.length, keyedSolved, rubricReviewed }, draftPolicies: appliedDrafts };
  const packageHash = digest(PACKAGE_CHECK_V2_VERSION, { blueprint: ref, artifacts: artifacts.map((a) => a.contentHash).sort(), evidence: issued ? evidence : null, result: body });
  return Object.freeze({ ...body, packageHash, humanReview: "PENDING" as const, isLearningEvidence: false as const });
}
