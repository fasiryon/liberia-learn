import { prisma } from "@/lib/db";
import { savedVersion } from "@/lib/interactive-labs/v2/pastVersions";

/**
 * One lab session for each pupil of a scheduled lesson. Linking the same lab again adds only the pupils who have none.
 * With a version, work saved in another version is kept as it is and the pupil gets a new session beside it: the old one
 * can only be read, so without a new one they could not work in the lab at all. */
export async function createLessonSessions(input: { labId: string; scheduledWorkId: string; schoolId: string; userIds: string[]; labVersion?: string }): Promise<{ count: number }> {
  const { labId, scheduledWorkId, schoolId, labVersion } = input;
  const usable = (observations: unknown) => { const version = savedVersion(observations); return !labVersion || !version || version === labVersion; };
  return prisma.$transaction(async (tx) => {
    // The table has no "one per pupil and lesson" rule, so two clicks at once wait for each other here.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`lab-sessions:${scheduledWorkId}:${labId}`}))`;
    const existing = new Set((await tx.labSession.findMany({ where: { labId, scheduledWorkId, schoolId }, select: { studentId: true, observations: true } })).filter((row) => usable(row.observations)).map((row) => row.studentId));
    const data = [...new Set(input.userIds)].filter((studentId) => !existing.has(studentId)).map((studentId) => ({ labId, studentId, scheduledWorkId, schoolId }));
    return data.length ? tx.labSession.createMany({ data }) : { count: 0 };
  });
}
