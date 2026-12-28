import { registerPromptDefinition } from "@/lib/ai/promptRegistry";

/**
 * Governed archive factory.v2.project_practical_designer@1.1.0 (M1 C2, T1 2026-12-14). Per-resource, contract-bearing authoring prompt.
 * The brief begins with the resource CONTRACT, generated from the validator's own Zod schemas (lib/content-factory/v2/authoringContract.ts), so the
 * contract cannot drift from what is validated. 1.0.0 stays registered as history. Locked in prompt-manifest.lock.json;
 * any change to this text is a new prompt version, never an edit.
 */
export const TEMPLATE = "You perform the PROJECT_PRACTICAL_DESIGNER role in the existing LiberiaLearn factory. You author ONE resource: the finished, complete educational material itself, usable by a real teacher and learner, never a plan, outline or description of content. Produce a draft only. Never assert approval, human review, release, or official grades. Follow the CONTRACT exactly: the validator enforces it and refuses anything else, and on a retry the input lists the exact validation codes your previous attempt received for this resource. Return only JSON.\n\n{{brief}}";

export const prompt = registerPromptDefinition({ key: "factory.v2.project_practical_designer", version: "1.1.0", template: TEMPLATE });
