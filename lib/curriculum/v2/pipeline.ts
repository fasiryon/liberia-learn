/**
 * Curriculum V2 generation pipeline.
 *
 *   governed curriculum source → objective/ontology retrieval (authoringContext)
 *   → generation brief → structured candidate generation (LLM or author)
 *   → strict parse → deterministic validation → assembly (server authority)
 *   → curriculum review package → HUMAN REVIEW → governed approval → release → Lesson Player V2
 *
 * Interactive Learning V4 (default): the brief also carries the subject's instructional pattern, the Visual
 * Teaching Block Registry catalogue for the grade and subject, and the V4 limits; the candidate is
 * candidate-lesson-v2/1.1.0 and must pass the registry and the V4 standard. `standard: "V2_LEGACY"` reproduces
 * 1.0.0 generation exactly (archived prompt 1.0.0, unchanged brief).
 *
 * AI stops at "structured candidate generation". Everything after it is deterministic server
 * code, and approval/release are governed human decisions outside this module: the pipeline
 * returns a DRAFT artifact or a rejection, never a persisted, approved or published lesson.
 */
import { buildPrompt } from "@/lib/ai/promptRegistry";
import type { RouterOptions, RouterResult } from "@/lib/ai/routedCompletion";
import { curriculumV2LessonArchive, curriculumV2PromptHash } from "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.0.0";
// V4 generation uses 1.2.0 (1.1.0 + checker-supported worked-solution forms, T1 12-13). 1.1.0 stays archived and is
// still imported so its registration (and hash) remains available for reproducing earlier V4 artifacts.
import "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.1.0";
import { curriculumV4_2LessonArchive as curriculumV4LessonArchive, curriculumV4_2PromptHash as curriculumV4PromptHash } from "@/lib/ai/prompts/archive/curriculum.v2.lesson/1.2.0";
import { MATH_PRACTICE_TARGET, V4_LIMITS } from "@/lib/curriculum/v4/standard";
import { INSTRUCTION_PATTERNS, PHASE_LABEL, SHARED_PHASES, V4_INSTRUCTION_STANDARD } from "@/lib/learner-experience/teaching/instruction";
import { TEACHING_BLOCK_REGISTRY_VERSION, generationCatalogue, subjectFamily } from "@/lib/learner-experience/teaching/registry";
import { listLabExperiences, isGradeAppropriate } from "@/lib/learner-experience/labExperience";
import { assembleCurriculumLessonV2, type AssemblyOutcome } from "./assemble";
import type { AuthoringContext } from "./authoringContext";
import { briefMisconceptions } from "./authoringMisconceptions";
import { RENDERABLE_FALLBACKS, RENDERABLE_INTERACTIONS } from "./deliverability";
import { CANDIDATE_LESSON_V2_CONTRACT_V4 } from "./contract";
import { CandidateRejectedError, candidateLessonJsonSchema, parseCandidateLessonV2, type TeachingBlockValidation } from "./parse";
import { COMPLETION_FOR, validateCandidateAgainstContext, type ValidationContext } from "./validate";
import type { CandidateLessonV2, ReviewGap } from "./contract";
import { goldenGuidance } from "./goldenExample";
import { MATH_PRACTICE_RULES, TIME_RULES, blockRulesFor } from "./lessonRules";
import { z } from "zod";
import { registryForVersion, type RegistryVersion } from "@/lib/learner-experience/teaching/registries";
import { canonicalToolIds, toolFitsContext } from "./tools";
import { allowedValues, enforcedLessonFormat, withoutNulls } from "./enforcedFormat";

export type CompletionFn = (options: RouterOptions) => Promise<Pick<RouterResult, "content" | "model">>;
/** A factory blueprint binds proposed objectives and source pins; it does not invent an ontology release. */
export type CandidateAuthoringContext = ValidationContext & { sourceBindingHash: string; brief: Record<string, unknown>; teachingRegistryVersion?: RegistryVersion };
export type CandidateDraftOutcome = { status: "CANDIDATE_DRAFT"; candidate: CandidateLessonV2; gaps: readonly ReviewGap[];
  sourceBindingHash: string; promptKey: string; promptVersion: string; promptHash: string; model: string }
  | { status: "REJECTED"; errors: readonly string[]; gaps: readonly ReviewGap[]; retryCodes?: readonly string[] };
type GenerationOptions = { complete: CompletionFn; now?: () => Date; standard?: GenerationStandard; validation?: TeachingBlockValidation;
  /** Rules the finished lesson is checked against, told to its writer (factory orders only). */
  lessonRequirements?: readonly string[];
  /** Why the previous attempt was refused: closed codes from lessonRetryCodes(), never the refused text. */
  previousRefusal?: readonly string[];
  /** This writer's own refused lesson, sent back only to this writer with previousRefusal, so the right parts are kept. */
  previousReply?: string;
  /** Have the provider enforce the lesson's shape (enforcedFormat.ts). Only for a completion that honours responseSchema. */
  enforceFormat?: boolean };

const RETRY_CODE = /^[a-z][a-z0-9_]{1,79}(?:@[A-Za-z0-9_.$]{1,160})?$/;
let names: Set<string> | null = null;
/** A place keeps list positions and field names of our own schemas; any other name (a generator can invent one) becomes "field". */
function closedPlace(code: string): string {
  const at = code.indexOf("@");
  if (at < 0) return code;
  if (!names) {
    names = new Set(["$"]);
    const collect = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      for (const [key, child] of Object.entries(node)) {
        if (key === "properties" && child && typeof child === "object") for (const name of Object.keys(child)) names!.add(name);
        collect(child);
      }
    };
    collect([candidateLessonJsonSchema(), generationCatalogue().map((block) => block.schema)]);
  }
  return `${code.slice(0, at)}@${code.slice(at + 1).split(".").map((part) => /^\d{1,3}$/.test(part) || names!.has(part) ? part : "field").join(".")}`;
}
/** Refusal codes a second attempt may be told. A scene id the generator wrote becomes the scene's position; other detail is dropped. */
export function lessonRetryCodes(codes: readonly string[], sceneIds: readonly string[] = []): string[] {
  return [...new Set(codes.map((code) => {
    if (RETRY_CODE.test(code)) return closedPlace(code);
    const at = code.indexOf(":"), head = at < 0 ? "" : code.slice(0, at), scene = sceneIds.indexOf(code.slice(at + 1));
    if (!/^[a-z][a-z0-9_]{1,79}$/.test(head)) return "validation_failed_unlisted";
    return scene < 0 ? head : `${head}@scenes.${scene}`;
  }))].slice(0, 80);
}

/** The candidate's exact JSON shape, narrowed to what this brief allows. Without it a generator can only guess field names. */
function candidateShape(phases: readonly string[], standard: string): Record<string, unknown> {
  const schema = candidateLessonJsonSchema() as { properties: Record<string, any>; required: string[] };
  schema.properties.contractVersion = { type: "string", const: CANDIDATE_LESSON_V2_CONTRACT_V4 };
  schema.properties.instruction.properties.standard = { type: "string", const: standard };
  const scene = schema.properties.scenes.items, teaching = scene.properties.teaching;
  teaching.properties.phase = { type: "string", enum: phases };
  teaching.properties.blocks.items = { description: "One block from brief.blocks, with exactly the fields of that block's own schema." };
  teaching.properties.visual = { description: "Optional: one more block from brief.blocks." };
  schema.required = [...new Set([...schema.required, "instruction"])];
  scene.required = [...new Set([...scene.required, "teaching"])];
  return schema;
}
const SHAPE_RULES = [
  "Return ONE JSON object that validates against candidateSchema: exactly these field names, every required field, no other fields. The brief's own field names (candidateContract, blockRegistry, blocks and so on) are not fields of the lesson.",
  "Blocks go in scenes[].teaching.blocks. Every string is non-empty. Every id is lowercase letters, digits and hyphens, and unique.",
  "Each objective has scenes with purpose MODEL_WORKED_EXAMPLE, then GUIDED_PRACTICE, then INDEPENDENT_PRACTICE. Every INDEPENDENT_PRACTICE scene has pedagogy.scaffoldLevel NONE.",
  // Links between fields that validate.ts refuses and a JSON schema cannot express.
  "ageBand is the brief's ageBand. Every scene except INTRO, OBJECTIVE and REVIEW names at least one objective id. misconceptions lists only misconception ids from the brief; everywhere else use only ids listed there.",
  `completion follows interaction.kind: ${Object.entries(COMPLETION_FOR).map(([kind, completion]) => `${kind} is ${completion}`).join("; ")}. Use no other interaction kind.`,
  "SINGLE_CHOICE is allowed only in scenes of type CHECK_UNDERSTANDING, PRACTICE or GUIDED_EXAMPLE, with evidence.kind FORMATIVE_OBSERVATION. formativeKey.expectedOptionId is the id of one of that item's options.",
  "evidence.kind is NONE unless the interaction is SINGLE_CHOICE, FREE_RESPONSE or ASSESSMENT_HANDOFF; learner blocks alone use NONE. For SINGLE_CHOICE and FREE_RESPONSE, evidence.responses has one entry per item or prompt: responseKey is exactly its id, objectiveId is one of that scene's objectiveIds. MASTERY_RESPONSE is only for the ASSESSMENT_HANDOFF scene.",
  "The last scene has type MASTERY_CHECK, purpose ASSESS_MASTERY, phase ASSESS and an ASSESSMENT_HANDOFF whose assessmentRequestId is the id of the one entry in assessmentRequests. INTRO, if used, is the first scene. dependsOn names earlier scenes only.",
  "tools.requested and tools.prohibited are [] unless the brief lists tool ids. labProposals is [] and there is no LAB scene unless the brief lists labs. accessibility.textAlternative has at least 20 characters and is not the title. A scene whose offline.mode is not FULL_OFFLINE has a fallback.",
  "Never write a web address anywhere, and never put a colon straight after the words http, https, ftp, data or javascript, even in an ordinary sentence: write Look at the data. There are 3 of 4.",
  "Write compact JSON without indentation or line breaks between fields, and use 10 to 12 scenes with short texts: a reply over the output limit is cut off and lost.",
];

/** The only facts a generator sees: built from the pinned context, never from the candidate. */
export function buildGenerationBrief(context: AuthoringContext): Record<string, unknown> {
  const objectiveIds = new Set(context.objectives.map((objective) => objective.id));
  return {
    grade: context.grade,
    subject: context.subject,
    ageBand: context.ageBand,
    objectives: context.objectives.map((objective) => ({ id: objective.id, statement: objective.statement, conceptIds: objective.conceptIds, sourceConfidence: objective.sourceConfidence })),
    interactionGuidance: context.objectives.map((objective) => {
      const spec = context.interactions[objective.id];
      return { objectiveId: objective.id, need: spec?.need ?? "NONE", rationale: spec?.rationale ?? "", offlineFallback: spec?.offlineFallback ?? null, plannedEnhancementGap: spec?.plannedEnhancement?.gapCode ?? null };
    }),
    prerequisiteConceptIds: context.prerequisiteConceptIds,
    governedMisconceptions: briefMisconceptions(context.governedMisconceptions),
    tools: canonicalToolIds().filter((tool) => toolFitsContext(tool, { grade: context.grade, subject: context.subject, lessonType: "lesson" }) || toolFitsContext(tool, { grade: context.grade, subject: context.subject, lessonType: "practice" })),
    labs: listLabExperiences().filter((lab) => lab.objectiveIds.some((id) => objectiveIds.has(id)) && isGradeAppropriate(lab, context.grade)).map((lab) => ({ labId: lab.labId, objectiveIds: lab.objectiveIds.filter((id) => objectiveIds.has(id)), released: lab.release.status === "RELEASED" })),
    supportedInteractions: [...RENDERABLE_INTERACTIONS],
    supportedFallbacks: [...RENDERABLE_FALLBACKS],
    mediaRendering: "No media renderer: any MEDIA_REQUIRED item needs an objective-preserving fallback.",
  };
}

export type GenerationStandard = "V4" | "V2_LEGACY";

/** The V4 brief: the V2 brief plus the instructional pattern, the block catalogue and the standard's limits. */
export function buildV4GenerationBrief(context: AuthoringContext): Record<string, unknown> {
  return { ...buildGenerationBrief(context), ...v4InstructionBrief(context) };
}

function v4InstructionBrief(context: Pick<AuthoringContext, "grade" | "subject">, version: RegistryVersion = TEACHING_BLOCK_REGISTRY_VERSION): Record<string, unknown> {
  const family = subjectFamily(context.subject);
  const registry = registryForVersion(version);
  const blocks = version === TEACHING_BLOCK_REGISTRY_VERSION ? generationCatalogue(context)
    : Object.values(registry.entries).filter(entry => context.grade >= entry.grades[0] && context.grade <= entry.grades[1] &&
      (entry.subjects === "ANY" || entry.subjects.some(subject => subject === family))).map(entry => ({ type: entry.type,
      label: entry.label, purpose: entry.purpose, interactive: entry.interactive, engagement: entry.engagement,
      feedback: entry.feedback, provenance: entry.provenance, schema: z.toJSONSchema(registry.schemas[entry.type]) }));
  const phases = [...(family ? INSTRUCTION_PATTERNS[family] : []), ...SHARED_PHASES];
  return {
    candidateContract: "candidate-lesson-v2/1.1.0",
    shapeRules: SHAPE_RULES,
    candidateSchema: candidateShape(phases, V4_INSTRUCTION_STANDARD),
    instructionStandard: V4_INSTRUCTION_STANDARD,
    blockRegistry: version,
    subjectFamily: family,
    pattern: family ? INSTRUCTION_PATTERNS[family].map((phase) => ({ phase, label: PHASE_LABEL[phase] })) : [],
    sharedPhases: SHARED_PHASES,
    blocks,
    timeRules: TIME_RULES,
    blockRules: blockRulesFor(blocks.map((block) => block.type)),
    ...(family === "MATHEMATICS" ? { practiceRules: MATH_PRACTICE_RULES } : {}),
    ...goldenGuidance(family ?? "", context.grade),
    limits: { ...V4_LIMITS, ...(family === "MATHEMATICS" ? { mathPracticePerConcept: MATH_PRACTICE_TARGET } : {}) },
  };
}

export function generationPrompt(standard: GenerationStandard) {
  return standard === "V4"
    ? { archive: curriculumV4LessonArchive, hash: curriculumV4PromptHash, brief: buildV4GenerationBrief }
    : { archive: curriculumV2LessonArchive, hash: curriculumV2PromptHash, brief: buildGenerationBrief };
}

export function generateCurriculumLessonV2(input: GenerationOptions & { context: AuthoringContext; assembly?: "LESSON" }): Promise<AssemblyOutcome>;
export function generateCurriculumLessonV2(input: GenerationOptions & { context: CandidateAuthoringContext; assembly: "CANDIDATE_ONLY" }): Promise<CandidateDraftOutcome>;
export async function generateCurriculumLessonV2(input: GenerationOptions & ({ context: AuthoringContext; assembly?: "LESSON" } |
  { context: CandidateAuthoringContext; assembly: "CANDIDATE_ONLY" })): Promise<AssemblyOutcome | CandidateDraftOutcome> {
  const prompt = generationPrompt(input.standard ?? "V4");
  const v4 = (input.standard ?? "V4") === "V4" ? v4InstructionBrief(input.context, "teachingRegistryVersion" in input.context ? input.context.teachingRegistryVersion : undefined) as { candidateSchema: Record<string, any>; blocks: { type: string; schema: Record<string, any> }[] } : null;
  const refusalCodes = lessonRetryCodes(input.previousRefusal ?? []);
  const allowed = v4 ? allowedValues(refusalCodes, v4.candidateSchema, v4.blocks.map((block) => block.type)) : {};
  const brief = JSON.stringify({ ...(input.assembly === "CANDIDATE_ONLY"
    ? { ...input.context.brief, ...v4InstructionBrief(input.context, input.context.teachingRegistryVersion) } : prompt.brief(input.context)),
    ...(input.lessonRequirements ? { lessonRequirements: input.lessonRequirements } : {}),
    ...(input.previousRefusal?.length ? { previousRefusal: { note: "Your last reply was refused. Each code names a fault, and after @ the place in the JSON. Return the whole lesson again. Change what the codes name and anything that depends on it; keep every other part as it was.",
      codes: refusalCodes, ...(Object.keys(allowed).length ? { allowedValues: allowed } : {}) } } : {}) });
  const messages: RouterOptions["messages"] = [
    { role: "system", content: buildPrompt(prompt.archive.systemKey) },
    { role: "user", content: buildPrompt(prompt.archive.userKey, { brief }) },
    ...(input.previousReply && input.previousRefusal?.length ? [{ role: "assistant" as const, content: input.previousReply },
      { role: "user" as const, content: "That lesson was refused for the codes in previousRefusal. Correct those faults in it and return the whole lesson JSON now." }] : []),
  ];
  const result = await input.complete({
    messages,
    responseFormat: "json",
    ...(input.enforceFormat && v4 ? { responseSchema: enforcedLessonFormat(v4.candidateSchema, v4.blocks) } : {}),
    forceSmartTier: true,
    aiUsage: {
      route: "curriculum-v2-generation",
      feature: "curriculum",
      requestType: "curriculum_v2_lesson",
      subject: input.context.subject,
      promptKey: prompt.archive.key,
      promptVersion: prompt.archive.version,
      promptHash: prompt.hash,
    },
  });
  try {
    const candidate = parseCandidateLessonV2(input.enforceFormat ? withoutNulls(result.content) : result.content, input.validation);
    // A V4 request must come back as a V4 candidate; an old-shape lesson is not silently accepted.
    if ((input.standard ?? "V4") === "V4" && candidate.contractVersion !== CANDIDATE_LESSON_V2_CONTRACT_V4) return { status: "REJECTED", errors: ["candidate_contract_not_v4"], gaps: [], retryCodes: ["candidate_contract_not_v4"] };
    if (input.assembly === "CANDIDATE_ONLY") {
      const validation = validateCandidateAgainstContext(candidate, input.context, input.validation);
      if (validation.errors.length) return { status: "REJECTED", errors: validation.errors, gaps: validation.gaps,
        retryCodes: lessonRetryCodes(validation.errors, candidate.scenes.map((scene) => scene.id)) };
      return { status: "CANDIDATE_DRAFT", candidate, gaps: validation.gaps, sourceBindingHash: input.context.sourceBindingHash,
        promptKey: prompt.archive.key, promptVersion: prompt.archive.version, promptHash: prompt.hash, model: result.model };
    }
    const outcome = assembleCurriculumLessonV2({
      candidate,
      context: input.context,
      validation: input.validation,
      generation: { origin: "AI_GENERATED", promptKey: prompt.archive.key, promptVersion: prompt.archive.version, promptHash: prompt.hash, model: result.model, generatedAt: (input.now?.() ?? new Date()).toISOString() },
    });
    return outcome.status === "REJECTED" ? { ...outcome, retryCodes: lessonRetryCodes(outcome.errors, candidate.scenes.map((scene) => scene.id)) } : outcome;
  } catch (error) {
    if (error instanceof CandidateRejectedError) return { status: "REJECTED", errors: [error.code, ...error.issues], gaps: [], retryCodes: lessonRetryCodes([error.code, ...error.retryCodes]) };
    throw error;
  }
}
