/**
 * Visual Teaching Block Registry `teaching-blocks/1.4.0` (additive). CANDIDATE: not frozen and not admitted.
 *
 * - ./registries.ts does not know this version, so no learner package can use it: only demo lessons and tests can. Admitting
 *   it there is T2's decision, and must come with two rules in the scene contract: a picture belongs in a scene's blocks,
 *   never in its `visual` slot, and its subject and grade must fit.
 * - 1.1.0, 1.2.0 and 1.3.0 stay byte-identical, so packages sealed under them validate exactly as before.
 * - The one change is NARRATED_PICTURE: watch one idea happen while it is explained, in under a minute. Its sentences,
 *   drawing and question are computed from the picture's own numbers (./models/narratedPicture.ts).
 * - It never gates Continue: the same words are always on screen, for a learner without sound.
 */
import { z } from "zod";
import { subjectFamily_1_1 } from "./instruction-1.1";
import { PICTURE_SCHEMA, PICTURE_TOPICS, pictureProblems, pictureSeconds } from "./models/narratedPicture";
import { BLOCK_SCHEMAS_1_3, TEACHING_BLOCK_REGISTRY_1_3, validateBlockReferences_1_3, validateBlock_1_3, type BlockType_1_3, type VisualBlock_1_3 } from "./registry-1.3";
import type { BlockContext_1_2, RegistryEntry_1_2 } from "./registry-1.2";

export const TEACHING_BLOCK_REGISTRY_VERSION_1_4 = "teaching-blocks/1.4.0" as const;
export const NARRATED_PICTURE_SCHEMA = z.strictObject({ type: z.literal("NARRATED_PICTURE"), id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), picture: PICTURE_SCHEMA });
export type NarratedPictureData = z.infer<typeof NARRATED_PICTURE_SCHEMA>;
export const isNarratedPicture = (block: { type: string }): block is NarratedPictureData => block.type === "NARRATED_PICTURE";

export const BLOCK_SCHEMAS_1_4 = Object.freeze({ ...BLOCK_SCHEMAS_1_3, NARRATED_PICTURE: NARRATED_PICTURE_SCHEMA });
export type BlockType_1_4 = BlockType_1_3 | "NARRATED_PICTURE";
export type VisualBlock_1_4 = VisualBlock_1_3 | NarratedPictureData;
export type RegistryEntry_1_4 = Readonly<Omit<RegistryEntry_1_2, "type" | "since" | "seconds"> & {
  type: BlockType_1_4; since: RegistryEntry_1_2["since"] | typeof TEACHING_BLOCK_REGISTRY_VERSION_1_4; seconds: (block: VisualBlock_1_4) => number;
}>;

const earlier = Object.fromEntries(Object.entries(TEACHING_BLOCK_REGISTRY_1_3).map(([type, e]) => [type, Object.freeze({ ...e, seconds: (b: VisualBlock_1_4) => e.seconds(b as Parameters<typeof e.seconds>[0]) })])) as Record<BlockType_1_3, RegistryEntry_1_4>;
export const TEACHING_BLOCK_REGISTRY_1_4: Readonly<Record<BlockType_1_4, RegistryEntry_1_4>> = Object.freeze({
  ...earlier,
  NARRATED_PICTURE: Object.freeze<RegistryEntry_1_4>({ type: "NARRATED_PICTURE", since: TEACHING_BLOCK_REGISTRY_VERSION_1_4, label: "Watch and listen", purpose: "Watch one idea happen while it is explained in under a minute. It explains; a lab is where the learner changes things.",
    subjects: ["MATHEMATICS", "SCIENCE"], grades: [4, 10], interactive: true, engagement: "EXPLANATION", feedback: "DERIVED_FROM_MODEL", keyPolicy: "NONE", assessment: "FORMATIVE_ONLY", offline: "FULL", provenance: "NOT_APPLICABLE", minInlineSize: 280,
    seconds: (b) => pictureSeconds((b as NarratedPictureData).picture) }),
});

/** Strict 1.4.0 parse: 1.3.0 for every earlier block; schema, truth and subject/grade fit for NARRATED_PICTURE. */
export function validateBlock_1_4(input: unknown, context?: BlockContext_1_2): { block: VisualBlock_1_4 | null; problems: string[] } {
  if (typeof input !== "object" || input === null || (input as { type?: unknown }).type !== "NARRATED_PICTURE") return validateBlock_1_3(input, context);
  const parsed = NARRATED_PICTURE_SCHEMA.safeParse(input);
  if (!parsed.success) return { block: null, problems: parsed.error.issues.slice(0, 5).map((issue) => `block_schema:NARRATED_PICTURE:${issue.path.join(".") || "$"}:${issue.message}`) };
  const { picture, id } = parsed.data, topic = PICTURE_TOPICS[picture.kind], problems = pictureProblems(picture).map((problem) => `${problem}:${id}`);
  if (context) {
    if (subjectFamily_1_1(context.subject) !== topic.subject) problems.push(`block_subject_unfit:NARRATED_PICTURE:${context.subject}`);
    if (context.grade < topic.grades[0] || context.grade > topic.grades[1]) problems.push(`block_grade_unfit:NARRATED_PICTURE:${context.grade}`);
  }
  return { block: parsed.data, problems };
}

/** 1.3.0's references, with picture ids still counted as used. Ready for admission; only tests call it today. */
export function validateBlockReferences_1_4(blocks: readonly VisualBlock_1_4[]): string[] {
  const problems = validateBlockReferences_1_3(blocks.filter((b): b is VisualBlock_1_3 => !isNarratedPicture(b)));
  const ids = blocks.flatMap((b) => ("id" in b ? [b.id] : []));
  return new Set(ids).size === ids.length || problems.includes("duplicate_block_id") ? problems : ["duplicate_block_id", ...problems];
}
