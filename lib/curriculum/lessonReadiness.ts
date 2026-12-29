/** The check a pupil's screen makes, run before a lesson is released and before it can count as done. */
import { projectStudentLessonPayload } from "@/lib/curriculum/studentLessonProjection";
import { CURRICULUM_V2_PAYLOAD_KEY, isNativeCurriculumV2Payload } from "@/lib/curriculum/v2/contract";
import { describeTeachingBlockProblems, teachingBlockProblems } from "@/lib/learner-experience/teaching/teachingDelivery";

/** Why pupils cannot open this stored lesson, or null when they can. Older text lessons are not judged here. */
export function lessonRefusalReason(payload: unknown): string | null {
  if (!isNativeCurriculumV2Payload(payload) || projectStudentLessonPayload(payload).studentReady === true) return null;
  const lesson = (payload as Record<string, unknown>)[CURRICULUM_V2_PAYLOAD_KEY] as { scenes?: unknown; teachingVersions?: unknown } | undefined;
  return describeTeachingBlockProblems(teachingBlockProblems(lesson?.scenes, lesson?.teachingVersions)) || "the lesson does not pass the checks for pupils";
}

/** Shown as it is to the person who releases the lesson. */
export class LessonNotReadyError extends Error {
  readonly status = 422;
  constructor(reason: string) {
    super(`This lesson cannot be released because pupils could not open it. ${reason}.`);
    this.name = "LessonNotReadyError";
  }
}

/** Blocks without a stated version would have to be guessed at later, so such a lesson is never released (owner, 2026-12-27). */
function versionMissing(payload: unknown): string | null {
  if (!isNativeCurriculumV2Payload(payload)) return null;
  const lesson = (payload as Record<string, unknown>)[CURRICULUM_V2_PAYLOAD_KEY] as { scenes?: { teaching?: unknown }[]; teachingVersions?: unknown } | undefined;
  return Array.isArray(lesson?.scenes) && lesson.scenes.some((scene) => scene?.teaching) && !lesson.teachingVersions
    ? "it does not say which version of the teaching blocks it was made with" : null;
}

export function assertLessonReadyForPupils(payload: unknown): void {
  const reason = lessonRefusalReason(payload) ?? versionMissing(payload);
  if (reason) throw new LessonNotReadyError(reason);
}
