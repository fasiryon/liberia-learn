/**
 * Strict Curriculum V2 candidate parser (Codex P1-3).
 *
 * Generated JSON is untrusted. This is the security boundary, not TypeScript types and not
 * Phase A's validateLessonExperience:
 *   1. size bound before parsing;
 *   2. a deep key scan that rejects authority-bearing and assessment-secret keys at any depth;
 *   3. strict schemas (unknown keys rejected) with bounded strings and arrays;
 *   4. no URLs anywhere (asset references come only from governed media, never generation).
 * Authority (objectives' meaning, release identity, approval, lab release) is never read from
 * the candidate; assemble.ts constructs it from trusted authoring context.
 */
import { z } from "zod";
import { SCENE_TYPES } from "@/lib/learner-experience/types";
import { INSTRUCTION_PHASES, V4_INSTRUCTION_STANDARD } from "@/lib/learner-experience/teaching/instruction";
import { INSTRUCTION_PHASES_1_1, INSTRUCTION_STANDARDS } from "@/lib/learner-experience/teaching/instruction-1.1";
import { validateBlock } from "@/lib/learner-experience/teaching/registry";
import {
  CANDIDATE_LESSON_V2_CONTRACT, CANDIDATE_LESSON_V2_CONTRACT_V4, FALLBACK_KINDS, INSTRUCTIONAL_PURPOSES, INTERACTION_KINDS, MEDIA_KINDS, MEDIA_REQUIREMENTS,
  OFFLINE_MODES, PEDAGOGY_STRATEGIES, REPRESENTATIONS, RESPONSE_TYPES, SCAFFOLD_LEVELS, V2_LIMITS, type CandidateLessonV2,
} from "./contract";

export class CandidateRejectedError extends Error {
  /** `retryCodes`: fixed codes with field names and positions from our own schema only, never text the generator wrote. */
  constructor(readonly code: string, readonly issues: readonly string[] = [], readonly retryCodes: readonly string[] = [code]) {
    super(issues.length ? `${code}: ${issues.slice(0, 5).join("; ")}` : code);
    this.name = "CandidateRejectedError";
  }
}

/** Keys that would let generated content assert governance, publication, learner state or authority. */
export const AUTHORITY_KEYS = Object.freeze([
  "approved", "approval", "approvalState", "approvalStatus", "approvedBy", "approvedAt", "approver",
  "released", "release", "releaseId", "releaseIdentity", "releaseStatus", "published", "publishedAt", "publication",
  "status", "state", "reviewState", "reviewStatus", "governance", "lifecycle", "lifecycleState",
  "moeApprovalState", "moeApproved", "authority", "curriculumAuthority", "provenance", "contextHash",
  "mastery", "masteryLevel", "masteryUpdate", "masteryMutation", "canonicalMasteryMutation",
  "nextLesson", "nextAction", "teacherOverride", "override", "learnerState", "studentEligible", "eligibility",
]);

/** Assessment secrets that must never be generated into a lesson artifact (keys go to the assessment authority). */
export const SECRET_KEYS = Object.freeze([
  "answer", "answers", "answerKey", "answerKeys", "correctIndex", "correctAnswer", "correctOption", "correct", "isCorrect",
  "solution", "solutions", "rubric", "scoring", "scoringRubric", "score", "points", "markScheme", "expectedAnswer",
  "explanationForTeacher", "teacherNotes", "teacherNote", "teacherGuide", "hiddenRubric",
]);

const AUTHORITY_SET = new Set(AUTHORITY_KEYS.map((key) => key.toLowerCase()));
const SECRET_SET = new Set(SECRET_KEYS.map((key) => key.toLowerCase()));
const URL_PATTERN = /\b(?:https?|ftp|data|javascript):/i;

/** Walks every key and string at every depth. */
export function scanCandidate(value: unknown, path = "$", issues: string[] = []): string[] {
  if (typeof value === "string") {
    if (URL_PATTERN.test(value)) issues.push(`url_forbidden:${path}`);
    return issues;
  }
  if (Array.isArray(value)) { value.forEach((entry, index) => scanCandidate(entry, `${path}[${index}]`, issues)); return issues; }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (AUTHORITY_SET.has(lower)) issues.push(`authority_field_forbidden:${path}.${key}`);
      if (SECRET_SET.has(lower)) issues.push(`secret_field_forbidden:${path}.${key}`);
      scanCandidate(entry, `${path}.${key}`, issues);
    }
  }
  return issues;
}

const S = (max: number = V2_LIMITS.stringChars) => z.string().trim().min(1).max(max);
const ID = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "id must be a lowercase slug");
const IDS = (max = 12) => z.array(ID).max(max);
const AGE_BANDS = ["EARLY_PRIMARY", "UPPER_PRIMARY", "JUNIOR_SECONDARY", "SENIOR_SECONDARY"] as const;
const EVIDENCE_TYPES = ["LESSON_COMPLETION", "CLASSWORK", "HOMEWORK", "PRACTICE", "QUIZ", "DIAGNOSTIC", "EXAM_TEST", "PROJECT", "PRACTICAL", "LAB", "SIMULATION"] as const;
const OBJECTIVE_ID = z.string().regex(/^[a-z0-9][a-z0-9-]{2,160}$/);
const TOOL_ID = z.string().regex(/^[a-z0-9-]{2,48}$/);
const TOOLS = z.object({ requested: z.array(TOOL_ID).max(6), prohibited: z.array(TOOL_ID).max(12) }).strict();
const BODY = z.object({ body: S(), keyPoints: z.array(S(300)).max(V2_LIMITS.keyPoints).optional() }).strict();

const option = z.object({ id: ID, text: S(300), feedback: S(400) }).strict();
const interaction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("NONE") }).strict(),
  z.object({ kind: z.literal("DIAGRAM_REVEAL"), steps: z.array(z.object({ id: ID, label: S(120), description: S(400) }).strict()).min(2).max(V2_LIMITS.stepsPerDiagram) }).strict(),
  z.object({
    kind: z.literal("SINGLE_CHOICE"),
    items: z.array(z.object({ id: ID, prompt: S(500), options: z.array(option).min(2).max(V2_LIMITS.optionsPerItem), formativeKey: z.object({ expectedOptionId: ID }).strict() }).strict()).min(1).max(V2_LIMITS.itemsPerScene),
  }).strict(),
  z.object({ kind: z.literal("FREE_RESPONSE"), prompts: z.array(z.object({ id: ID, prompt: S(500), minLength: z.number().int().min(1).max(400) }).strict()).min(1).max(V2_LIMITS.itemsPerScene) }).strict(),
  z.object({ kind: z.literal("LAB_LAUNCH"), labCandidateId: ID }).strict(),
  z.object({ kind: z.literal("ASSESSMENT_HANDOFF"), assessmentRequestId: ID }).strict(),
  ...(["MULTI_SELECT", "NUMERIC", "MATCHING", "ORDERING", "DIAGRAM_LABELING", "DRAG_DROP", "SIMULATION_OBSERVATION"] as const).map((kind) =>
    z.object({ kind: z.literal(kind), prompt: S(500), elements: z.array(S(200)).min(1).max(12) }).strict()),
]);

const evidence = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("NONE") }).strict(),
  z.object({
    kind: z.enum(["FORMATIVE_OBSERVATION", "LAB_OBSERVATION", "REFLECTION", "MASTERY_RESPONSE"]),
    evidenceType: z.enum(EVIDENCE_TYPES),
    responses: z.array(z.object({
      responseKey: ID, objectiveId: OBJECTIVE_ID, responseType: z.enum(RESPONSE_TYPES), scaffoldLevel: z.enum(SCAFFOLD_LEVELS), misconceptionId: ID.optional(),
    }).strict()).min(1).max(V2_LIMITS.itemsPerScene),
  }).strict(),
]);

const scene = z.object({
  id: ID,
  type: z.enum(SCENE_TYPES),
  title: S(140),
  purpose: z.enum(INSTRUCTIONAL_PURPOSES),
  objectiveIds: z.array(OBJECTIVE_ID).max(4),
  learnerAction: S(400),
  content: z.object({
    body: S(),
    keyPoints: z.array(S(300)).max(V2_LIMITS.keyPoints).optional(),
    ageVariants: z.object(Object.fromEntries(AGE_BANDS.map((band) => [band, BODY.optional()])) as Record<(typeof AGE_BANDS)[number], z.ZodOptional<typeof BODY>>).strict().optional(),
  }).strict(),
  interaction,
  fallback: z.object({ kind: z.enum(FALLBACK_KINDS), content: S(), objectivePreserved: z.boolean() }).strict().optional(),
  media: z.array(z.object({ id: ID, kind: z.enum(MEDIA_KINDS), requirement: z.enum(MEDIA_REQUIREMENTS), description: S(600), altText: S(600), transcript: S().optional() }).strict()).max(3).optional(),
  tools: TOOLS,
  expectedObservation: S(600).optional(),
  hints: z.array(S(400)).max(V2_LIMITS.hintsPerScene),
  feedback: z.object({ onSuccess: S(400), onStruggle: S(400) }).strict().optional(),
  misconceptionIds: IDS(),
  evidence,
  accessibility: z.object({ textAlternative: S(), keyboardPath: S(400), reducedMotion: z.enum(["NOT_APPLICABLE", "STATIC_EQUIVALENT"]), nonPointerAlternative: S(600).optional() }).strict(),
  offline: z.object({ mode: z.enum(OFFLINE_MODES), note: S(400) }).strict(),
  completion: z.enum(["VIEWED", "ALL_STEPS_REVEALED", "ALL_ANSWERED", "ALL_RESPONSES_WRITTEN", "LAB_RETURNED_OR_FALLBACK"]),
  pedagogy: z.object({ strategy: z.enum(PEDAGOGY_STRATEGIES), representation: z.enum(REPRESENTATIONS), scaffoldLevel: z.enum(SCAFFOLD_LEVELS) }).strict().optional(),
  dependsOn: IDS().optional(),
  // V4: blocks are parsed by the Visual Teaching Block Registry after the envelope (see parseCandidateLessonV2).
  teaching: z.object({ phase: z.enum(INSTRUCTION_PHASES_1_1 as [string, ...string[]]), blocks: z.array(z.unknown()).max(8), visual: z.unknown().optional() }).strict().optional(),
}).strict();

const CandidateSchema = z.object({
  contractVersion: z.enum([CANDIDATE_LESSON_V2_CONTRACT, CANDIDATE_LESSON_V2_CONTRACT_V4]),
  title: S(140),
  instruction: z.object({ standard: z.enum(INSTRUCTION_STANDARDS), retention: z.object({ delayDays: z.number().int().min(1).max(120), prompts: z.array(S(300)).max(6) }).strict() }).strict().optional(),
  estimatedMinutes: z.number().int().min(10).max(90),
  ageBand: z.enum(AGE_BANDS),
  pedagogy: z.object({ primaryStrategy: z.enum(PEDAGOGY_STRATEGIES), rationale: S(600) }).strict().optional(),
  prerequisiteAssumptions: z.array(S(300)).max(6),
  misconceptions: z.array(z.object({ id: ID, objectiveId: OBJECTIVE_ID, description: S(400), response: S(600) }).strict()).max(V2_LIMITS.misconceptions),
  scenes: z.array(scene).min(V2_LIMITS.scenes.min).max(V2_LIMITS.scenes.max),
  assessmentRequests: z.array(z.object({
    id: ID, objectiveIds: z.array(OBJECTIVE_ID).min(1).max(4), interaction: z.enum(INTERACTION_KINDS),
    evidenceType: z.enum(["QUIZ", "DIAGNOSTIC", "PRACTICE"]), difficulty: z.enum(["INTRO", "CORE", "STRETCH"]),
    misconceptionIds: IDS(), tools: TOOLS, offline: z.enum(OFFLINE_MODES),
  }).strict()).max(V2_LIMITS.assessmentRequests),
  labProposals: z.array(z.object({
    id: ID, labId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/), objectiveId: OBJECTIVE_ID, placementSceneId: ID,
    requirement: z.enum(["REQUIRED", "RECOMMENDED", "OPTIONAL"]), checkIds: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)).max(12), rationale: S(600),
  }).strict()).max(V2_LIMITS.labCandidates),
}).strict();

/** The exact shape parseCandidateLessonV2 accepts, from the parser's own schema, for the generator's brief. */
export const candidateLessonJsonSchema = () => z.toJSONSchema(CandidateSchema, { unrepresentable: "any" }) as Record<string, unknown>;

/** A block problem as `<fixed code>@<place>`: the registry's code, or the kind of schema fault and its field. Its message may quote the generator, so it is never used. */
function blockRetryCode(problem: string, place: string): string {
  const [code, , field = "", ...message] = problem.split(":");
  if (code !== "block_schema") return `${/^[a-z_]{2,60}$/.test(code) ? code : "candidate_block_invalid"}@${place}`;
  const text = message.join(":").trim();
  const kind = /^unrecognized/i.test(text) ? "unknown_field" : /^too (small|big)/i.exec(text)?.[0].toLowerCase().replace(" ", "_")
    ?? (/^invalid (input|option)/i.test(text) ? "wrong_type_or_value" : "invalid");
  return `block_schema_${kind}@${place}${field && field !== "$" ? `.${field}` : ""}`;
}

/** Parse untrusted generator output. Throws CandidateRejectedError; never returns a partial artifact. */
export type TeachingBlockValidation = Readonly<{
  instructionalRole?: "DIFFERENTIATED_SUPPORT" | "END_OF_DAY_REFLECTION";
  teachingRegistryVersion?: "teaching-blocks/1.2.0" | "teaching-blocks/1.3.0";
  teachingBlockValidator?: (input: unknown, context?: { subject: string; grade: number }) => { problems: readonly string[]; block?: unknown };
}>;
export function parseCandidateLessonV2(raw: unknown, validation?: TeachingBlockValidation): CandidateLessonV2 {
  let value = raw;
  if (typeof raw === "string") {
    if (Buffer.byteLength(raw, "utf8") > V2_LIMITS.candidateBytes) throw new CandidateRejectedError("candidate_too_large");
    try { value = JSON.parse(raw); } catch { throw new CandidateRejectedError("candidate_not_json"); }
  } else if (Buffer.byteLength(JSON.stringify(raw ?? null), "utf8") > V2_LIMITS.candidateBytes) {
    throw new CandidateRejectedError("candidate_too_large");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CandidateRejectedError("candidate_not_object");
  const forbidden = scanCandidate(value);
  if (forbidden.length) throw new CandidateRejectedError(forbidden.some((issue) => issue.startsWith("authority")) ? "candidate_authority_injection" : forbidden.some((issue) => issue.startsWith("secret")) ? "candidate_secret_field" : "candidate_url_forbidden", forbidden,
    forbidden.map((issue) => `${issue.slice(0, issue.indexOf(":"))}@${/^[a-z_]+:\$\.scenes(\[\d+\])/.exec(issue)?.[1].replace(/\[(\d+)\]/, "scenes.$1") ?? "$"}`));
  const parsed = CandidateSchema.safeParse(value);
  if (!parsed.success) throw new CandidateRejectedError("candidate_schema_invalid", parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    parsed.error.issues.map((issue) => `schema_${issue.code}@${issue.path.join(".") || "$"}`));
  const candidate = parsed.data;
  // New phases require the explicitly declared additive standard. Legacy inputs keep their old vocabulary.
  if (candidate.instruction?.standard !== "liberialearn-v4-instruction/1.1.0" && candidate.scenes.some(s => s.teaching && !(INSTRUCTION_PHASES as readonly string[]).includes(s.teaching.phase))) throw new CandidateRejectedError("candidate_phase_requires_instruction_1_1");
  // V4 fields belong to 1.1.0 only, so a 1.0.0 artifact (and its hash) can never change meaning.
  if (candidate.contractVersion === CANDIDATE_LESSON_V2_CONTRACT && (candidate.instruction || candidate.scenes.some((scene) => scene.teaching))) throw new CandidateRejectedError("candidate_v4_fields_require_1_1_0");
  if (candidate.contractVersion === CANDIDATE_LESSON_V2_CONTRACT_V4 && !candidate.instruction) throw new CandidateRejectedError("candidate_v4_instruction_required");
  // Every visual teaching block must be a registered type with valid content and a consistent model.
  const blockProblems: string[] = [], blockCodes: string[] = [];
  const scenes = candidate.scenes.map((scene, position) => {
    if (!scene.teaching) return scene;
    const check = (input: unknown, path: string) => {
      const result = (validation?.teachingBlockValidator ?? validateBlock)(input);
      blockProblems.push(...result.problems.map((problem) => `${scene.id}.${path}: ${problem}`));
      blockCodes.push(...result.problems.map((problem) => blockRetryCode(problem, `scenes.${position}.${path.replace(/\[(\d+)\]/, ".$1")}`)));
      return result.block;
    };
    const blocks = scene.teaching.blocks.map((block, index) => check(block, `teaching.blocks[${index}]`));
    const visual = scene.teaching.visual === undefined ? undefined : check(scene.teaching.visual, "teaching.visual");
    return { ...scene, teaching: { phase: scene.teaching.phase, blocks, ...(visual ? { visual } : {}) } };
  });
  if (blockProblems.length) throw new CandidateRejectedError("candidate_block_invalid", blockProblems, blockCodes);
  return { ...candidate, scenes } as CandidateLessonV2;
}
