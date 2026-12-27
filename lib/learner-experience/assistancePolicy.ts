import { localKeyBlocks } from "./teaching/answerBoundary";
import type { Scene } from "./types";

type AssistedStep = Pick<Scene, "type" | "tools" | "teaching"> & Readonly<{ interaction: Readonly<{ kind: string }> }>;
/** Interactions that ask the pupil something. The helper would be answering for them. */
const QUESTIONS: ReadonlySet<string> = new Set(["ASSESSMENT_HANDOFF", "FREE_RESPONSE", "MULTIPLE_CHOICE"]);

/**
 * Whether help is offered on a step; the server asks this again for its own copy of the lesson.
 * Every kind of question is closed, scored or not, including a teaching block that has an answer.
 * An approved assistance contract could later tell scaffolded practice from independent work. This grants no scoring.
 */
export function sceneAllowsTutor(scene: AssistedStep): boolean {
  return scene.type !== "MASTERY_CHECK"
    && scene.type !== "CHECK_UNDERSTANDING"
    && !QUESTIONS.has(scene.interaction.kind)
    && localKeyBlocks(scene).length === 0
    && !scene.tools.prohibited.some(id => /tutor|assistant/i.test(id));
}
