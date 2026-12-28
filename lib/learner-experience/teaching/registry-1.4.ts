/**
 * Visual Teaching Block Registry `teaching-blocks/1.4.0` (additive; owner 2026-11-20 decision 5). DRAFT until CoS freezes it
 * (the 1.3.0 precedent: shape accepted by CoS, golden check, then frozen; change only through a new additive version).
 *
 * - 1.1.0, 1.2.0 and 1.3.0 stay byte-identical: their schemas, entries and validators are imported, never edited, so a
 *   package sealed under any of them validates exactly as before. Every non-SET_GROUPS block validates as under 1.3.0.
 * - The one change: SET_GROUPS, the equal-groups manipulative the Grade 4 Mathematics cell records as missing
 *   (SET_FRACTION_MANIPULATIVE_REQUIRED, lib/learning-authority/cells/grade4Math.ts:103). Model: ./setGroups.ts.
 * - Rules: the total shares into equal groups; take <= groups; TEACH carries a formative key equal to take x total/groups;
 *   INDEPENDENT carries no key at all (nothing to leak); Mathematics, Grades 2-6.
 */
import { z } from "zod";
import { BLOCK_SCHEMAS_1_3, TEACHING_BLOCK_REGISTRY_1_3, validateBlock_1_3, validateBlockReferences_1_3, type BlockType_1_3, type VisualBlock_1_3 } from "./registry-1.3";
import { TEACHING_BLOCK_REGISTRY_VERSION_1_2, type BlockContext_1_2, type RegistryEntry_1_2 } from "./registry-1.2";
import { subjectFamily_1_1 } from "./instruction-1.1";
import type { SetGroupsBlock } from "./setGroups";

export const TEACHING_BLOCK_REGISTRY_VERSION_1_4 = "teaching-blocks/1.4.0" as const;

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "block_id_format");
const line = z.string().trim().min(1).max(600);
const word = z.string().trim().min(1).max(40);
export const SET_GROUPS_SCHEMA = z.strictObject({
  type: z.literal("SET_GROUPS"), id, mode: z.enum(["TEACH", "INDEPENDENT"]),
  item: z.strictObject({ one: word, many: word }),
  total: z.number().int().min(2).max(30), groups: z.number().int().min(2).max(10), take: z.number().int().min(1).max(10),
  prompt: line, explainPrompt: line, caption: line,
  formativeKey: z.strictObject({ count: z.number().int().min(0).max(30) }).optional(),
});

export const BLOCK_SCHEMAS_1_4 = Object.freeze({ ...BLOCK_SCHEMAS_1_3, SET_GROUPS: SET_GROUPS_SCHEMA });
export type BlockType_1_4 = BlockType_1_3 | "SET_GROUPS";
export type VisualBlock_1_4 = VisualBlock_1_3 | z.infer<typeof SET_GROUPS_SCHEMA>;
export type RegistryEntry_1_4 = Readonly<Omit<RegistryEntry_1_2, "type" | "since" | "seconds"> & {
  type: BlockType_1_4; since: RegistryEntry_1_2["since"] | typeof TEACHING_BLOCK_REGISTRY_VERSION_1_2 | typeof TEACHING_BLOCK_REGISTRY_VERSION_1_4;
  seconds: (block: VisualBlock_1_4) => number;
}>;

export const TEACHING_BLOCK_REGISTRY_1_4: Readonly<Record<BlockType_1_4, RegistryEntry_1_4>> = Object.freeze({
  ...(TEACHING_BLOCK_REGISTRY_1_3 as unknown as Record<BlockType_1_3, RegistryEntry_1_4>),
  SET_GROUPS: Object.freeze({ type: "SET_GROUPS", since: TEACHING_BLOCK_REGISTRY_VERSION_1_4, label: "Equal groups of a set",
    purpose: "Deal the counters of a set into equal groups, take some of the groups, write the fraction and the number of counters, and explain why (identify and find a fraction of a set).",
    subjects: ["MATHEMATICS"], grades: [2, 6], interactive: true, engagement: "PRACTICE", feedback: "DERIVED_FROM_MODEL", keyPolicy: "FORMATIVE_LOCAL",
    assessment: "FORMATIVE_ONLY", offline: "FULL", provenance: "NOT_APPLICABLE", minInlineSize: 300, seconds: () => 150 }) as unknown as RegistryEntry_1_4,
});

/** The paper / no-device equivalent: the same task with real objects or a drawing, and never the answer. */
export function setGroupsTextAlternative(block: SetGroupsBlock): string {
  return `${block.prompt} Paper or no device: use ${block.total} ${block.item.many} (or draw ${block.total} small circles). Draw ${block.groups} rings and share the ${block.item.many} one at a time until every ring has the same number. `
    + `Take ${block.take} of the ${block.groups} equal groups. Write the fraction of the ${block.item.many} you took and how many ${block.item.many} that is. Then explain: ${block.explainPrompt}`;
}

function setGroupsSemantics(b: z.infer<typeof SET_GROUPS_SCHEMA>): string[] {
  const problems: string[] = [];
  if (b.total % b.groups !== 0) problems.push("set_groups_not_divisible");
  if (b.take > b.groups) problems.push("set_groups_take_exceeds_groups");
  if (b.item.one.toLowerCase() === b.item.many.toLowerCase()) problems.push("set_groups_item_plural_missing");
  if (b.mode === "TEACH" && !b.formativeKey) problems.push("set_groups_teach_key_missing");
  if (b.mode === "TEACH" && b.formativeKey && b.total % b.groups === 0 && b.formativeKey.count !== (b.total / b.groups) * b.take) problems.push("set_groups_key_wrong");
  if (b.mode === "INDEPENDENT" && b.formativeKey) problems.push("set_groups_independent_key_forbidden");
  return problems;
}

/** Strict 1.4.0 parse: SET_GROUPS here; every other block exactly as 1.3.0. */
export function validateBlock_1_4(input: unknown, context?: BlockContext_1_2): { block: VisualBlock_1_4 | null; problems: string[] } {
  const type = typeof input === "object" && input !== null && "type" in input ? String((input as { type: unknown }).type) : "";
  if (type !== "SET_GROUPS") return validateBlock_1_3(input, context);
  const parsed = SET_GROUPS_SCHEMA.safeParse(input);
  if (!parsed.success) return { block: null, problems: parsed.error.issues.slice(0, 5).map((issue) => `block_schema:SET_GROUPS:${issue.path.join(".") || "$"}:${issue.message}`) };
  const problems = setGroupsSemantics(parsed.data);
  if (context) {
    const entry = TEACHING_BLOCK_REGISTRY_1_4.SET_GROUPS, family = subjectFamily_1_1(context.subject);
    if (entry.subjects !== "ANY" && (!family || !entry.subjects.includes(family))) problems.push(`block_subject_unfit:SET_GROUPS:${context.subject}`);
    if (context.grade < entry.grades[0] || context.grade > entry.grades[1]) problems.push(`block_grade_unfit:SET_GROUPS:${context.grade}`);
  }
  return { block: parsed.data, problems };
}

/** Same-package references: 1.3.0's; SET_GROUPS references nothing. */
export function validateBlockReferences_1_4(blocks: readonly VisualBlock_1_4[]): string[] {
  return validateBlockReferences_1_3(blocks.filter((b): b is VisualBlock_1_3 => b.type !== "SET_GROUPS"));
}
