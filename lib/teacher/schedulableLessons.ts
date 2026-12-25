/**
 * Which lessons may go on a class's schedule: finished ones the class's pupils would be able to open.
 * The list a teacher chooses from and the check when the choice is saved use the same rule.
 */
import { prisma } from "@/lib/db";
import { learnerRowAllowed } from "@/lib/curriculum/learnerEligibility";
import { buildCurriculumDisplayTitle } from "@/lib/curriculum/title";

export const SCHEDULABLE_SELECT = {
  schoolId: true, teacherCreated: true, status: true, visibility: true, versionId: true, payload: true,
  curriculumVersion: { select: { status: true } }, provenance: { select: { lifecycleState: true } },
} as const;
type Row = { schoolId: string | null; teacherCreated: boolean | null; status: string; visibility: unknown; versionId?: string | null; payload: unknown; curriculumVersion?: { status: string } | null; provenance?: { lifecycleState: string } | null };

const READY = ["published", "APPROVED"];
const LIMIT = 300;

export const LESSON_NOT_FOUND = { error: "This lesson was not found." } as const;
export const LESSON_NOT_READY = { error: "This lesson is not ready for pupils yet. Choose one that is published." } as const;

/** Null when the lesson may be scheduled. Another school's lesson gets the same answer as a missing one. */
export function scheduleRefusal(schoolId: string | null | undefined, lesson: Row | null) {
  const ours = lesson && (lesson.schoolId ? lesson.schoolId === schoolId : !lesson.teacherCreated);
  if (!ours) return { status: 404, body: LESSON_NOT_FOUND };
  return READY.includes(lesson.status) && learnerRowAllowed(lesson) ? null : { status: 409, body: LESSON_NOT_READY };
}

/** The lessons of one grade that this school may put on a schedule. */
export async function listSchedulableLessons(schoolId: string, grade: number) {
  const rows = await prisma.curriculumContent.findMany({
    where: { grade, contentType: { in: ["lesson", "LESSON"] }, status: { in: READY }, OR: [{ schoolId: null, teacherCreated: false }, { schoolId }] },
    select: { contentId: true, title: true, subject: true, grade: true, ...SCHEDULABLE_SELECT },
    orderBy: [{ subject: "asc" }, { title: "asc" }],
    take: LIMIT + 1,
  });
  return {
    more: rows.length > LIMIT,
    lessons: rows.slice(0, LIMIT).filter((row) => !scheduleRefusal(schoolId, row)).map((row) => ({
      contentId: row.contentId, subject: row.subject,
      title: buildCurriculumDisplayTitle({ title: row.title, subject: row.subject, gradeLevel: row.grade, payload: row.payload }),
    })),
  };
}
