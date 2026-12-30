import { isDeepStrictEqual } from "node:util";
import { Prisma, type HomeworkSubmission } from "@prisma/client";
import { prisma } from "@/lib/db";
import { demoGradeClasses, demoGradeLimit } from "@/lib/demo/gradeRule";

/** Homework that no teacher has marked or reviewed. Only this can be replaced by the pupil. */
export const UNMARKED_HOMEWORK = { teacherScore: null, aiReviewed: false } as const;

export const HOMEWORK_MARKED = {
  code: "HOMEWORK_MARKED",
  error: "Your teacher has already marked this homework, so the answers cannot be changed.",
} as const;

export type HomeworkRefusal = "marked" | "newer";

/**
 * The one writer for a pupil's homework answers, used by every online route and by offline sync.
 *
 * The conditions are part of the write itself, so homework marked or reviewed a moment earlier is never replaced.
 * New answers always clear the AI suggestion, which belonged to the old ones. `writtenAt` is the time a device gives for
 * work done offline: older work never replaces newer work, and a device clock set in the future counts as now.
 * The same answers sent twice are accepted, so a reply that was lost does not become an error.
 * The caller must already have checked that the pupil is enrolled in the class. In the showcase, homework of another
 * grade looks missing (404) and nothing is written.
 */
export async function recordHomeworkSubmission(input: {
  homeworkId: string;
  studentId: string;
  /** From the database, for the showcase grade rule. */
  pupil: Readonly<{ schoolId: string | null | undefined; currentGrade: number | null | undefined }>;
  answers: Prisma.InputJsonValue;
  clientSubmissionId?: string;
  writtenAt?: Date;
}): Promise<{ ok: true; submission: HomeworkSubmission } | { ok: false; refusal: HomeworkRefusal; current: HomeworkSubmission }> {
  const { homeworkId, studentId, pupil, answers, clientSubmissionId, writtenAt } = input;
  const key = { homeworkId, studentId };
  const now = new Date();
  const submittedAt = writtenAt && writtenAt < now ? writtenAt : now;

  return prisma.$transaction(async (tx) => {
    if (demoGradeLimit(pupil.schoolId, pupil.currentGrade) !== null &&
      !(await tx.homework.findFirst({ where: { id: homeworkId, Class: demoGradeClasses(pupil.schoolId, pupil.currentGrade) }, select: { id: true } }))) throw Object.assign(new Error("Homework not found"), { status: 404 });
    await tx.homeworkSubmission.createMany({ data: [{ ...key, answers, submittedAt }], skipDuplicates: true });
    const changed = await tx.homeworkSubmission.updateMany({
      where: { ...key, ...UNMARKED_HOMEWORK, ...(writtenAt ? { submittedAt: { lte: submittedAt } } : {}) },
      data: { answers, submittedAt, aiScore: null, aiFeedback: Prisma.DbNull, ...(clientSubmissionId ? { clientSubmissionId } : {}) },
    });
    const current = await tx.homeworkSubmission.findUniqueOrThrow({ where: { homeworkId_studentId: key } });
    if (changed.count === 1 || isDeepStrictEqual(current.answers, answers)) return { ok: true as const, submission: current };
    return { ok: false as const, refusal: current.teacherScore !== null || current.aiReviewed ? "marked" as const : "newer" as const, current };
  });
}
