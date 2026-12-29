import { resolveTutorContext, type TutorContextPackage } from "@/lib/ai/tutor/tutorContext";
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
      return { context: await resolveTutorContext({ id, role: "STUDENT", schoolId: evalCase.schoolId }, { contentId }) };
    } catch (error) {
      const status = (error as { status?: number }).status;
      // Older-format lessons and question steps have no helper, so there is no answer to measure.
      if (status === 403) return { notMeasured: "helper_closed_for_lesson" };
      if (status !== 404) return { notMeasured: "lesson_lookup_failed" };
    }
  }
  return { notMeasured: "lesson_not_open_to_test_learner" };
}
