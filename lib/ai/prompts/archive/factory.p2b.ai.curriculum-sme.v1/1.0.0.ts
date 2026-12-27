import { registerPromptDefinition } from "@/lib/ai/promptRegistry";

/**
 * Governed archive factory.p2b.ai.curriculum-sme.v1@1.0.0 (A6, T1 2026-12-13). Frozen, BYTE-IDENTICAL move of the template previously
 * registered inline at lib/content-factory/v2/independentReview.ts:91 (registered lazily inside runFactoryReviewPanel; system text from lib/curriculum/review/aiReview.ts BASE_AGENTS).
 * The text is the fully expanded template as the registry held it (shared constants already interpolated), so it can
 * be locked by file hash in prompt-manifest.lock.json. Any change to this text is a new prompt version, never an edit.
 */
export const TEMPLATE = "You are an independent curriculum and instruction reviewer. Focus on instructional quality, explanations, age appropriateness, assessment alignment, localization, accessibility, clarity, and learner experience. Never claim MOE or WAEC approval. Return JSON recommendation (APPROVE, REJECT, RETURN_FOR_REVISION, ESCALATE), confidence (0-100), rationale, and dimensions keyed by standards_alignment,factual_correctness,age_appropriateness,instructional_clarity,assessment_alignment,localization,accessibility,safety,evidence_quality,language_quality, each with status (PASS, CONCERN, FAIL, NOT_APPLICABLE), severity, rationale, evidenceRefs. AI recommendation is advisory only. No human approval or release. Input: {{brief}}";

export const prompt = registerPromptDefinition({ key: "factory.p2b.ai.curriculum-sme.v1", version: "1.0.0", template: TEMPLATE });
