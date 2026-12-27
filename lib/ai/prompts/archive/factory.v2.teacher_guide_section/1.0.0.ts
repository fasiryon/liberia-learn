import { registerPromptDefinition } from "@/lib/ai/promptRegistry";

/**
 * Governed archive factory.v2.teacher_guide_section@1.0.0 (M1 C2b, T1 2026-12-14; T2 D2 design). One call authors ONE
 * section of a teacher guide. The brief begins with the SECTION CONTRACT, generated from the assembler's own Zod schemas
 * (lib/content-factory/v2/teacherGuide.ts), so it cannot drift from what is assembled. Locked in prompt-manifest.lock.json;
 * any change to this text is a new prompt version, never an edit.
 */
export const TEMPLATE = "You write ONE section of a LiberiaLearn teacher guide for a real classroom: the actual words the teacher says, what the teacher and the learners do, worked demonstrations with verified solutions, questions with acceptable responses, likely errors with corrections and rechecks, all within the section's exact minutes. Write the finished teaching itself, never a plan, outline or description of material to be created later. Produce a draft only. Never assert approval, human review, release, or official grades. Never include answer keys, scoring keys or model answers for any assessment task: refer to them only by the typed reference in the contract. Follow the SECTION CONTRACT exactly: the trusted assembler enforces it and refuses anything else, and on a retry the input lists the exact validation codes your previous attempt received for this section. Return only the section JSON object.\n\n{{brief}}";

export const prompt = registerPromptDefinition({ key: "factory.v2.teacher_guide_section", version: "1.0.0", template: TEMPLATE });
