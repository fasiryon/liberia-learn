import { classifyActivity, localKeyBlocks } from "./teaching/answerBoundary";
import type { Scene } from "./types";
import type { InstructionalPurpose } from "@/lib/curriculum/v2/contract";

type AssistedStep = Pick<Scene, "type" | "tools" | "teaching"> & Readonly<{ interaction: Readonly<{ kind: string }> }>;
/** Interactions that ask the pupil something. The helper would be answering for them. */
const QUESTIONS: ReadonlySet<string> = new Set(["ASSESSMENT_HANDOFF", "FREE_RESPONSE", "MULTIPLE_CHOICE"]);
/** Steps that only explain. A step that names no teaching phase has nothing else to say what it is. */
const EXPLAINING: ReadonlySet<string> = new Set(["INTRO", "OBJECTIVE", "EXPLANATION", "MEDIA", "GUIDED_EXAMPLE", "INTERACTIVE_DIAGRAM"]);

/** Purposes that only explain, for a step without a teaching phase. */
const explaining: InstructionalPurpose[] = ["HOOK_PHENOMENON", "STATE_OBJECTIVE", "ACTIVATE_PRIOR_KNOWLEDGE", "EXPLAIN_CONCEPT", "MODEL_WORKED_EXAMPLE", "GUIDED_PRACTICE", "ADDRESS_MISCONCEPTION"];
const EXPLAINING_PURPOSES: ReadonlySet<unknown> = new Set(explaining);
/** Purposes that may have help when the phase also says that the step teaches. Any other word, or no word, is closed. */
const guided: InstructionalPurpose[] = ["PREDICT", "INVESTIGATE", "REFLECT", "REVIEW"];
const PURPOSES_WITH_HELP: ReadonlySet<unknown> = new Set([...explaining, ...guided]);

/**
 * The server's answer. It also knows why the step was written, which the pupil's copy does not say.
 * A step whose purpose is missing or unknown, asks something, or disagrees with its phase is closed.
 */
export function stepAllowsTutor(scene: AssistedStep, purpose: string | undefined): boolean {
  if (!PURPOSES_WITH_HELP.has(purpose) || !sceneAllowsTutor(scene)) return false;
  if (scene.teaching) return classifyActivity({ ...scene, purpose }).kind === "TEACHING";
  // An investigation is guided only when the step itself is a guided example.
  return EXPLAINING_PURPOSES.has(purpose) || (purpose === "INVESTIGATE" && scene.type === "GUIDED_EXAMPLE");
}

/**
 * Whether help is offered on a step; the server asks more of its own copy of the lesson (stepAllowsTutor).
 * Every kind of question is closed, scored or not, including a teaching block that has an answer.
 * A step the pupil does alone is closed even when it asks nothing here, and so is a step whose kind is unclear.
 * An approved assistance contract could later tell scaffolded practice from independent work. This grants no scoring.
 */
export function sceneAllowsTutor(scene: AssistedStep): boolean {
  const explains = scene.teaching ? classifyActivity(scene).kind === "TEACHING" : EXPLAINING.has(scene.type);
  return explains
    && scene.type !== "MASTERY_CHECK"
    && scene.type !== "CHECK_UNDERSTANDING"
    && !QUESTIONS.has(scene.interaction.kind)
    && localKeyBlocks(scene).length === 0
    && !scene.tools.prohibited.some(id => /tutor|assistant/i.test(id));
}
