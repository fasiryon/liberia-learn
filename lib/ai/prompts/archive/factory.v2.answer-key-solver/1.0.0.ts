import { registerPromptDefinition } from "@/lib/ai/promptRegistry";

/**
 * Governed archive factory.v2.answer-key-solver@1.0.0 (A6, T1 2026-12-13). Frozen, BYTE-IDENTICAL move of the template previously
 * registered inline at lib/content-factory/v2/independentReview.ts:72.
 * The text is the fully expanded template as the registry held it (shared constants already interpolated), so it can
 * be locked by file hash in prompt-manifest.lock.json. Any change to this text is a new prompt version, never an edit.
 */
export const TEMPLATE = "Independently solve every supplied learner item. No author answer key is supplied. Return JSON {\"responses\":[{\"itemId\":\"exact id\",\"itemVersion\":\"exact version\",\"response\":{\"kind\":\"SINGLE_SELECT\",\"optionId\":\"chosen id\"}}]}. Use the item responseKind, NUMERIC value as string and unit as string or null, TEXT text, MULTI_SELECT optionIds, ORDERING order, MATCHING pairs. No extra fields. Items: {{brief}}";

export const prompt = registerPromptDefinition({ key: "factory.v2.answer-key-solver", version: "1.0.0", template: TEMPLATE });
