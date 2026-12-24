import { prisma } from "@/lib/db";

/** One subject's marked homework in a period. */
export type HomeworkMarks = { average: number; count: number };

/**
 * A student's marked homework by subject, for one school and one period.
 *
 * Only the teacher's score counts; an AI score is a suggestion. Homework belongs to the period its due date falls in,
 * or, with no due date, the day it was handed in. The last day counts to its end: homework is due at 23:59:59 UTC while
 * a term's end date may be stored as midnight. (Liberia is on UTC.)
 */
export async function loadHomeworkMarks(input: { studentId: string; schoolId: string; startDate: Date; endDate: Date }): Promise<Map<string, HomeworkMarks>> {
  const dayAfter = new Date(input.endDate);
  dayAfter.setUTCHours(24, 0, 0, 0);
  const period = { gte: input.startDate, lt: dayAfter };

  const rows = await prisma.homeworkSubmission.findMany({
    where: {
      studentId: input.studentId,
      teacherScore: { not: null },
      Homework: { Class: { schoolId: input.schoolId } },
      OR: [{ Homework: { dueAt: period } }, { Homework: { dueAt: null }, submittedAt: period }],
    },
    select: { teacherScore: true, Homework: { select: { Class: { select: { subject: true } } } } },
  });

  const scores = new Map<string, number[]>();
  for (const row of rows) {
    const subject = String(row.Homework.Class.subject);
    scores.set(subject, [...(scores.get(subject) ?? []), row.teacherScore!]);
  }
  return new Map([...scores].map(([subject, list]) => [subject, { average: Math.round(list.reduce((a, b) => a + b, 0) / list.length), count: list.length }]));
}
