import { validateBlock_1_2, validateBlockReferences_1_2 } from "@/lib/learner-experience/teaching/registry-1.2";

/** CoS approved P5-only composition of frozen validators. No dispatcher or version fallback. */
export const FACTORY_12_CONTRACTS = {
  registryVersion: "teaching-blocks/1.2.0",
  instructionStandard: "liberialearn-v4-instruction/1.1.0",
} as const;
export type Factory12Contracts = typeof FACTORY_12_CONTRACTS;
export const FACTORY_12_VALIDATION = { teachingBlockValidator: validateBlock_1_2 } as const;

export function assertFactory12Contracts(value: Factory12Contracts): void {
  if (value.registryVersion !== FACTORY_12_CONTRACTS.registryVersion || value.instructionStandard !== FACTORY_12_CONTRACTS.instructionStandard) throw Error("factory_12_contract_pair_required");
}

export function validateFactory12Blocks(blocks: readonly unknown[], context: { subject: string; grade: number }): string[] {
  const results = blocks.map(b => validateBlock_1_2(b, context));
  const problems = results.flatMap(r => r.problems);
  if (results.some(r => !r.block)) return problems;
  return [...problems, ...validateBlockReferences_1_2(results.map(r => r.block!))];
}
