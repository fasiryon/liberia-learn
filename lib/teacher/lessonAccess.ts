import { prisma } from "@/lib/db";

type Teacher = { id: string; schoolId?: string | null };
export type LessonRecord = { id: string; contentId: string; schoolId: string | null; teacherCreated: boolean | null; payload: unknown };
export const LESSON_RECORD_SELECT = { id: true, contentId: true, schoolId: true, teacherCreated: true, payload: true } as const;

const MAKE_A_COPY = {
  error: "This lesson is not yours to change. Make your own copy and edit that instead.",
  code: "MAKE_A_COPY",
} as const;

/**
 * Whether this teacher made the lesson. `editedById` is not proof: every edit writes it. A copy names its maker in
 * `copiedByUserId` (its `createdByUserId` is still the original author's), and the end of the maker's id is in its
 * permanent contentId; older copies have only that. If the two disagree, nobody made it. Any other lesson has the maker
 * the create route recorded.
 */
export function madeLesson(userId: string, lesson: Pick<LessonRecord, "contentId" | "teacherCreated" | "payload">): boolean {
  if (!lesson.teacherCreated) return false;
  const made = (lesson.payload ?? {}) as { createdByUserId?: unknown; copiedByUserId?: unknown };
  if (!lesson.contentId.startsWith("fork-")) return made.createdByUserId === userId;
  if (/^fork-(.+)-[0-9a-f]{8}$/.exec(lesson.contentId)?.[1] !== userId.slice(-8)) return false;
  return made.copiedByUserId === undefined || made.copiedByUserId === userId;
}

/** In place, a teacher changes only a lesson they made, in their own school. */
export function canEditLesson(user: Teacher, lesson: LessonRecord): boolean {
  return Boolean(user.schoolId) && lesson.schoolId === user.schoolId && madeLesson(user.id, lesson);
}

/** Null when the teacher may change the lesson. Another school's lesson gets the same answer as a missing one. */
export function editRefusal(user: Teacher, lesson: LessonRecord | null): { status: number; body: { error: string; code?: string } } | null {
  if (!lesson || (lesson.schoolId && lesson.schoolId !== user.schoolId)) return { status: 404, body: { error: "Lesson not found" } };
  return canEditLesson(user, lesson) ? null : { status: 403, body: MAKE_A_COPY };
}

/** Whether the teacher's school may use the lesson: a platform lesson, their school's, their own, or one shared with their school. */
export async function schoolMayUseLesson(user: Teacher, lesson: LessonRecord): Promise<boolean> {
  if (!user.schoolId) return false;
  if (lesson.schoolId === user.schoolId || (!lesson.schoolId && (!lesson.teacherCreated || madeLesson(user.id, lesson)))) return true;
  return Boolean(await prisma.lessonShare.findUnique({
    where: { lessonId_schoolId: { lessonId: lesson.id, schoolId: user.schoolId } },
    select: { id: true },
  }));
}

/** To open a lesson: it is theirs, or their school may use it and one of their classes there has it scheduled. */
export async function canOpenLesson(user: Teacher, lesson: LessonRecord): Promise<boolean> {
  if (canEditLesson(user, lesson)) return true;
  if (!user.schoolId || !(await schoolMayUseLesson(user, lesson))) return false;
  return Boolean(await prisma.class.findFirst({
    where: { teacherId: user.id, schoolId: user.schoolId, scheduledWork: { some: { contentId: lesson.contentId } } },
    select: { id: true },
  }));
}
