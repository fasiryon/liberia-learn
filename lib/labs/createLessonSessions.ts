import { prisma } from "@/lib/db";

/** One lab session for each pupil of a scheduled lesson. Linking the same lab again adds only the pupils who have none. */
export async function createLessonSessions(input: { labId: string; scheduledWorkId: string; schoolId: string; userIds: string[] }): Promise<{ count: number }> {
  const { labId, scheduledWorkId, schoolId } = input;
  return prisma.$transaction(async (tx) => {
    // The table has no "one per pupil and lesson" rule, so two clicks at once wait for each other here.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`lab-sessions:${scheduledWorkId}:${labId}`}))`;
    const existing = new Set((await tx.labSession.findMany({ where: { labId, scheduledWorkId, schoolId }, select: { studentId: true } })).map((row) => row.studentId));
    const data = [...new Set(input.userIds)].filter((studentId) => !existing.has(studentId)).map((studentId) => ({ labId, studentId, scheduledWorkId, schoolId }));
    return data.length ? tx.labSession.createMany({ data }) : { count: 0 };
  });
}
