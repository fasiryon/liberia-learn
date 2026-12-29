/**
 * Which teaching blocks keep a lesson from its pupils, and why. The one list behind the release check, the server log and
 * the pupil's own projection. A reason names the step and the block only, never what the block says or its answer.
 */
import { classifyActivity, localKeyBlocks } from "./answerBoundary";
import { isKnownRegistryVersion, validateBlockFor } from "./registries";
import { isGatedCodeBlock, isKnownInstructionStandard, phasesForInstructionStandard } from "./stemBlocks";

export type TeachingBlockProblem = Readonly<{ step: string; block: string; why: string }>;

type StepLike = Readonly<{ id?: unknown; type?: unknown; purpose?: unknown; teaching?: any }>;

/** Stored data is not trusted: a name is repeated only when it looks like a name. */
const name = (value: unknown) => (typeof value === "string" && /^[\w.:-]{1,80}$/.test(value) ? value : "unnamed");
const label = (block: any) => (block && typeof block === "object" && "id" in block ? `${name(block.type)} ${name(block.id)}` : name(block?.type));

/** `versions` are the ones stored with the lesson; without them the first registry and standard apply. */
export function teachingBlockProblems(steps: unknown, versions?: unknown): TeachingBlockProblem[] {
  if (!Array.isArray(steps)) return [];
  const { registryVersion = "teaching-blocks/1.1.0", instructionStandard = "liberialearn-v4-instruction/1.0.0" } = (versions ?? {}) as { registryVersion?: unknown; instructionStandard?: unknown };
  if (!isKnownRegistryVersion(registryVersion) || typeof instructionStandard !== "string" || !isKnownInstructionStandard(instructionStandard)) return [{ step: "all steps", block: "all blocks", why: "the app does not know the version of these blocks" }];
  const phases = phasesForInstructionStandard(instructionStandard);
  return steps.flatMap((step: StepLike): TeachingBlockProblem[] => {
    const teaching = step?.teaching;
    if (teaching === undefined || teaching === null) return [];
    const at = name(step.id);
    if (typeof teaching !== "object" || !Array.isArray(teaching.blocks)) return [{ step: at, block: "all blocks", why: "the blocks cannot be read" }];
    const blocks = [...teaching.blocks, ...(teaching.visual ? [teaching.visual] : [])];
    if (step.type === "MASTERY_CHECK") return blocks.map((block) => ({ step: at, block: label(block), why: "a mastery check cannot hold teaching blocks" }));
    const activity = classifyActivity(step);
    const unknownPhase = !phases.includes(teaching.phase) || (activity.kind === "AMBIGUOUS" && activity.reason !== "purpose_phase_conflict");
    const withAnswer = new Set<unknown>(localKeyBlocks(step));
    return [
      ...(unknownPhase ? [{ step: at, block: "all blocks", why: "the app cannot show this kind of step yet" }] : []),
      ...blocks.flatMap((block) => {
        if (validateBlockFor(registryVersion, block).problems.length || isGatedCodeBlock(block as { type: string })) return [{ step: at, block: label(block), why: "the app cannot show this block" }];
        if (!withAnswer.has(block) || activity.kind === "TEACHING") return [];
        return [{ step: at, block: label(block), why: activity.kind === "INDEPENDENT" ? "it holds its answer in a step that pupils do on their own" : "it holds its answer and the step is not clearly a teaching step" }];
      }),
    ];
  });
}

export const describeTeachingBlockProblems = (problems: readonly TeachingBlockProblem[]) =>
  problems.map(({ step, block, why }) => `step ${step}, block ${block}: ${why}`).join("; ");
