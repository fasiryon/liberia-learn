import { firstStepWithHelp, resolveTutorContext, type TutorContextPackage } from "@/lib/ai/tutor/tutorContext";
import { lessonIdVariants } from "@/lib/evals/retrieval";
import type { EvalCase } from "@/lib/evals/types";

/** Grade to user id of a designated test learner. Never a real pupil: their questions are sent to the AI provider. */
export type TestLearners = Record<string, string>;

export function readTestLearners(raw = process.env.EVAL_TEST_LEARNERS): TestLearners {
  if (!raw?.trim()) return {};
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.values(value).some((id) => typeof id !== "string" || !id.trim()))
    throw new Error('EVAL_TEST_LEARNERS must look like {"7":"user id"}');
  return value as TestLearners;
}

/** Opens the case's lesson through the access checks that a learner's own request passes. It never loosens them. */
export async function openStudentLesson(
  evalCase: Pick<EvalCase, "openLessonId" | "grade" | "schoolId">,
  learners: TestLearners
): Promise<{ context?: TutorContextPackage; notMeasured?: string }> {
  if (!evalCase.openLessonId) return {};
  const id = learners[String(evalCase.grade)];
  if (!id) return { notMeasured: "no_test_learner" };
  for (const contentId of lessonIdVariants(evalCase.openLessonId)) {
    try {
      const learner = { id, role: "STUDENT" as const, schoolId: evalCase.schoolId };
      // Help belongs to one step, so the question is asked from the first step that offers it.
      const sceneId = await firstStepWithHelp(learner, contentId);
      return { context: await resolveTutorContext(learner, { contentId, ...(sceneId ? { sceneId } : {}) }) };
    } catch (error) {
      const status = (error as { status?: number }).status;
      // An older-format lesson, or one with only question steps, has no helper, so there is no answer to measure.
      if (status === 403) return { notMeasured: "helper_closed_for_lesson" };
      if (status !== 404) return { notMeasured: "lesson_lookup_failed" };
    }
  }
  return { notMeasured: "lesson_not_open_to_test_learner" };
}
