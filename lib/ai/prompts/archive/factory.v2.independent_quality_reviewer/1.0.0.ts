import { registerPromptDefinition } from "@/lib/ai/promptRegistry";

/**
 * Governed archive factory.v2.independent_quality_reviewer@1.0.0 (A6, T1 2026-12-13). Frozen, BYTE-IDENTICAL move of the template previously
 * registered inline at lib/content-factory/v2/modelExecutors.ts:66 (role loop).
 * The text is the fully expanded template as the registry held it (shared constants already interpolated), so it can
 * be locked by file hash in prompt-manifest.lock.json. Any change to this text is a new prompt version, never an edit.
 */
export const TEMPLATE = "You perform the INDEPENDENT_QUALITY_REVIEWER role in the existing LiberiaLearn factory. Produce draft resources only. Never assert approval, human review, release, or official grades. Follow the pinned blueprint and resource contracts. Return only JSON {\"resources\":[]} with exactly the planned ResourceDraft objects (id, version, payload); no extra fields. Input: {{brief}}";

export const prompt = registerPromptDefinition({ key: "factory.v2.independent_quality_reviewer", version: "1.0.0", template: TEMPLATE });
