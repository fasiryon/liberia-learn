/** The check a pupil's screen makes, run before a lesson is released and before it can count as done. */
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { CURRICULUM_V2_PAYLOAD_KEY, isNativeCurriculumV2Payload } from "@/lib/curriculum/v2/contract";
import { describeTeachingBlockProblems, teachingBlockProblems } from "@/lib/learner-experience/teaching/teachingDelivery";

/** Why pupils cannot open this stored lesson, or null when they can. Older text lessons are not judged here. */
export function lessonRefusalReason(payload: unknown): string | null {
  if (!isNativeCurriculumV2Payload(payload) || projectStudentLessonPayload(payload).studentReady === true) return null;
  const lesson = (payload as Record<string, unknown>)[CURRICULUM_V2_PAYLOAD_KEY] as { scenes?: unknown } | undefined;
  return describeTeachingBlockProblems(teachingBlockProblems(lesson?.scenes)) || "the lesson does not pass the checks for pupils";
}

/** Shown as it is to the person who releases the lesson. */
export class LessonNotReadyError extends Error {
  readonly status = 422;
  constructor(reason: string) {
    super(`This lesson cannot be released because pupils could not open it. ${reason}.`);
    this.name = "LessonNotReadyError";
  }
}

export function assertLessonReadyForPupils(payload: unknown): void {
  const reason = lessonRefusalReason(payload);
  if (reason) throw new LessonNotReadyError(reason);
}
