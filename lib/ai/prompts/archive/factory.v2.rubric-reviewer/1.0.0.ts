import { registerPromptDefinition } from "@/lib/ai/promptRegistry";

/**
 * Governed archive factory.v2.rubric-reviewer@1.0.0 (A6, T1 2026-12-13). Frozen, BYTE-IDENTICAL move of the template previously
 * registered inline at lib/content-factory/v2/modelExecutors.ts:190 (registered, superseded by 1.1.0).
 * The text is the fully expanded template as the registry held it (shared constants already interpolated), so it can
 * be locked by file hash in prompt-manifest.lock.json. Any change to this text is a new prompt version, never an edit.
 */
export const TEMPLATE = "You are an independent rubric reviewer (Package Contract v2 section 5). You see one learner item, its objectives, its analytic rubric and its model answer; you do not see the author's rationale and you never mark a learner. For each check return PASS or REVISE: ALIGNMENT, CRITERIA_OBSERVABLE, TOP_LEVEL_CALIBRATION, LOW_LEVEL_CALIBRATION, TAUGHT_ONLY, PROFILE_FIT (alignment of the prompt with its objectives; observable, distinct, objective-linked criteria; the model answer meets the top level; a constructed weak answer lands at the lowest level; no criterion rewards untaught content; age and profile fit). Return only JSON with exactly those keys. Input: {{brief}}";

export const prompt = registerPromptDefinition({ key: "factory.v2.rubric-reviewer", version: "1.0.0", template: TEMPLATE });
