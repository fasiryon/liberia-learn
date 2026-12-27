/**
 * Owner D1 (binding, 2026-11-25): staged answer protection.
 *
 * - A block with registry `keyPolicy: "FORMATIVE_LOCAL"` carries its answer on the device (instant, offline feedback).
 *   That is AUTHORIZED INSTRUCTIONAL FEEDBACK only inside an activity EXPLICITLY classified as teaching/assisted practice.
 * - Independent activities (the V4 standard's INDEPENDENT_PHASES_1_1, and every MASTERY_CHECK) are protected: no local keys.
 * - A missing, unknown or contradictory classification fails closed (treated as protected).
 * - An activity with locally accessible answers never produces official mastery evidence; neither does a teaching activity.
 *
 * Classification uses only existing authority: the standard's declared and independent phases, the scene type and, when
 * present, the candidate's purpose. Nothing here is a new contract field.
 */
import { INDEPENDENT_PHASES_1_1, INSTRUCTION_PHASES_1_1 } from "./instruction-1.1";
import { KNOWN_REGISTRY_VERSIONS, registryForVersion } from "./registries";

export type ActivityClass =
  | Readonly<{ kind: "TEACHING" }>
  | Readonly<{ kind: "INDEPENDENT" }>
  | Readonly<{ kind: "AMBIGUOUS"; reason: "phase_missing" | "phase_unknown" | "purpose_phase_conflict" }>;

/** Candidate purposes that declare independent work (the same set the answer-separation checker uses). */
const INDEPENDENT_PURPOSES: ReadonlySet<string> = new Set(["INDEPENDENT_PRACTICE", "APPLY", "ASSESS_MASTERY"]);
const DECLARED_PHASES: ReadonlySet<string> = new Set(INSTRUCTION_PHASES_1_1);

type BlockLike = Readonly<{ type?: unknown }>;
type SceneLike = Readonly<{ type?: unknown; purpose?: unknown; teaching?: Readonly<{ phase?: unknown; blocks?: readonly BlockLike[]; visual?: BlockLike }> }>;

export function classifyActivity(scene: SceneLike): ActivityClass {
  if (scene.type === "MASTERY_CHECK") return { kind: "INDEPENDENT" };
  const phase = scene.teaching?.phase;
  if (typeof phase !== "string" || phase.length === 0) return { kind: "AMBIGUOUS", reason: "phase_missing" };
  if (!DECLARED_PHASES.has(phase)) return { kind: "AMBIGUOUS", reason: "phase_unknown" };
  const independentPhase = INDEPENDENT_PHASES_1_1.has(phase as never);
  if (typeof scene.purpose === "string" && INDEPENDENT_PURPOSES.has(scene.purpose) !== independentPhase) return { kind: "AMBIGUOUS", reason: "purpose_phase_conflict" };
  return independentPhase ? { kind: "INDEPENDENT" } : { kind: "TEACHING" };
}

/** Block types whose answers live on the device under ANY known registry version. */
const LOCAL_KEY_TYPES: ReadonlySet<string> = new Set(KNOWN_REGISTRY_VERSIONS.flatMap((version) =>
  Object.entries(registryForVersion(version).entries).filter(([, entry]) => (entry as { keyPolicy?: string }).keyPolicy === "FORMATIVE_LOCAL").map(([type]) => type)));
const KNOWN_TYPES: ReadonlySet<string> = new Set(KNOWN_REGISTRY_VERSIONS.flatMap((version) => Object.keys(registryForVersion(version).entries)));

/** Whether a block carries its answer on the device. An unknown block type is assumed to (fail closed). */
export function carriesLocalKey(block: BlockLike): boolean {
  return typeof block.type !== "string" || !KNOWN_TYPES.has(block.type) || LOCAL_KEY_TYPES.has(block.type);
}

export function localKeyBlocks(scene: SceneLike): BlockLike[] {
  const teaching = scene.teaching;
  if (!teaching) return [];
  return [...(teaching.blocks ?? []), ...(teaching.visual ? [teaching.visual] : [])].filter(carriesLocalKey);
}

/** Local keys are authorized instructional feedback only in an explicitly TEACHING activity. */
export function mayCarryLocalKeys(scene: SceneLike): boolean {
  return classifyActivity(scene).kind === "TEACHING";
}

/** Official mastery needs a protected (independent) activity with no locally accessible answer. */
export function mayProduceOfficialMastery(scene: SceneLike): boolean {
  return classifyActivity(scene).kind === "INDEPENDENT" && localKeyBlocks(scene).length === 0;
}
