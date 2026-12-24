import { prisma } from "@/lib/db";
import { learnerLifecycleAllowed } from "@/lib/curriculum/learnerEligibility";

/**
 * The one rule for which schools may find a lesson. The search index and both direct searches use it, so they cannot drift.
 *
 * The lesson's own school decides. With none, the school of the person who made it does: for a copy, the copier, because
 * a copy's `createdByUserId` is still the first author's. A lesson is for every school only when it is a released platform
 * lesson. Anything else is found by nobody; it never falls back to every school.
 *
 * This decides the school only. Callers keep their own check that the lesson is published.
 */
export type LessonAudience = { scope: "GLOBAL"; schoolId: null } | { scope: "SCHOOL"; schoolId: string };

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);

function makerId(lesson: { contentId: string; payload: unknown }): string | null {
  const payload = lesson.payload && typeof lesson.payload === "object" ? (lesson.payload as Record<string, unknown>) : {};
  return text(lesson.contentId.startsWith("fork-") ? payload.copiedByUserId : payload.createdByUserId);
}

/** Lessons missing from the result may be found by nobody. */
export async function lessonAudiences(ids: string[]): Promise<Map<string, LessonAudience>> {
  const audiences = new Map<string, LessonAudience>();
  if (ids.length === 0) return audiences;

  const lessons = await prisma.curriculumContent.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, contentId: true, schoolId: true, teacherCreated: true, versionId: true, payload: true,
      curriculumVersion: { select: { status: true } },
      provenance: { select: { lifecycleState: true } },
    },
  });
  const makerIds = [...new Set(lessons.filter((l) => !l.schoolId).map(makerId).filter((id): id is string => id !== null))];
  const makers = new Map(
    (makerIds.length > 0
      ? await prisma.user.findMany({ where: { id: { in: makerIds } }, select: { id: true, schoolId: true, isPlatformAdmin: true } })
      : []
    ).map((maker) => [maker.id, maker]),
  );

  for (const lesson of lessons) {
    if (lesson.schoolId) {
      audiences.set(lesson.id, { scope: "SCHOOL", schoolId: lesson.schoolId });
      continue;
    }
    const madeBy = makerId(lesson);
    const maker = madeBy ? makers.get(madeBy) : undefined;
    if (maker?.schoolId) {
      audiences.set(lesson.id, { scope: "SCHOOL", schoolId: maker.schoolId });
      continue;
    }
    const isCopy = lesson.contentId.startsWith("fork-");
    const platformMade = !lesson.teacherCreated && !isCopy && (madeBy === null || maker?.isPlatformAdmin === true);
    const released = (!lesson.versionId || lesson.curriculumVersion?.status === "ACTIVE") && learnerLifecycleAllowed(lesson.provenance);
    if (platformMade && released) audiences.set(lesson.id, { scope: "GLOBAL", schoolId: null });
  }
  return audiences;
}

export function maySchoolFind(audience: LessonAudience | undefined, schoolId: string | null | undefined): boolean {
  return audience !== undefined && (audience.scope === "GLOBAL" || (Boolean(schoolId) && audience.schoolId === schoolId));
}

/** A direct search reads this many times its limit, because some rows it reads are then left out. */
export const SEARCH_READ_FACTOR = 5;
