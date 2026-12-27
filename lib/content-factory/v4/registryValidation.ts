import { validateBlock_1_3, TEACHING_BLOCK_REGISTRY_1_3 } from '@/lib/learner-experience/teaching/registry-1.3';
import { validatePackageBlocks } from '@/lib/learner-experience/teaching/registries';
import { blockTextAlternative, type VisualBlock } from '@/lib/learner-experience/teaching/registry';
import { FACTORY_12_VALIDATION, assertFactory12Contracts, type Factory12Contracts } from './registry12Validation';

export const FACTORY_13_CONTRACTS = {registryVersion:'teaching-blocks/1.3.0',instructionStandard:'liberialearn-v4-instruction/1.1.0'} as const;
export type InstructionalRole = 'DIFFERENTIATED_SUPPORT' | 'END_OF_DAY_REFLECTION';
export type FactoryContracts = (Factory12Contracts | typeof FACTORY_13_CONTRACTS) & {instructionalRole?:InstructionalRole};
export function assertFactoryContracts(value: FactoryContracts): void {
 if(value.instructionalRole!==undefined&&!['DIFFERENTIATED_SUPPORT','END_OF_DAY_REFLECTION'].includes(value.instructionalRole)) throw Error('factory_instructional_role_unknown');
 if(value.registryVersion!=='teaching-blocks/1.3.0') return assertFactory12Contracts(value);
 if(!['teaching-blocks/1.2.0','teaching-blocks/1.3.0'].includes(value.registryVersion)||value.instructionStandard!=='liberialearn-v4-instruction/1.1.0') throw Error('factory_exact_contract_pair_required');
}
export function factoryValidation(value: FactoryContracts) {
 assertFactoryContracts(value);
 const validation=value.registryVersion==='teaching-blocks/1.2.0'?FACTORY_12_VALIDATION:{teachingRegistryVersion:'teaching-blocks/1.3.0' as const,teachingBlockValidator:validateBlock_1_3};
 return value.instructionalRole?{...validation,instructionalRole:value.instructionalRole}:validation;
}
export function validateFactoryBlocks(blocks: readonly unknown[],context:{subject:string;grade:number},contracts:FactoryContracts) {
 assertFactoryContracts(contracts); return validatePackageBlocks(contracts.registryVersion,blocks,context);
}
/** Factory metadata only; sealed declarations choose the parser. No runtime admission change. */
export function factoryBlockText(block: VisualBlock, contracts?:FactoryContracts):string {
 if(contracts?.registryVersion!=='teaching-blocks/1.3.0') return blockTextAlternative(block);
 const parsed=validateBlock_1_3(block); if(!parsed.block||parsed.problems.length) throw Error('factory_block_text_invalid');
 const b=parsed.block;
 if(b.type==='DESIGN_CYCLE') return [b.brief,...b.criteria.map(c=>`${c.description}: ${c.measure}, ${c.comparison==='AT_LEAST'?'at least':'at most'} ${c.target} ${c.unit}.`),...b.constraints,...b.safety,...b.testPlan,'Record only observations actually available. Compare both designs.'].join(' ');
 if(b.type==='MEASUREMENT_TABLE') return [b.title,b.originNote,...b.columns.map(c=>`${c.label} (${c.unit}), ${c.minimum} to ${c.maximum}.`),'Row 1 is Design 1. Row 2 is Design 2. Missing observations are not zero.'].join(' ');
 return blockTextAlternative(block);
}
export {TEACHING_BLOCK_REGISTRY_1_3};
