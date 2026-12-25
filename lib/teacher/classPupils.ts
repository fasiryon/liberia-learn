import { prisma } from "@/lib/db";
import { buildTeacherClassPerformance } from "@/lib/reporting/teacherClassPerformance";

export type ClassPupil = {
  studentId: string; name: string; lessonsFinished: number;
  /** The newest lesson quiz and the average of all of them, as percents. Null when the pupil has taken none. */
  lastQuiz: number | null; quizAverage: number | null;
  /** From real quiz results only. */
  findingItHard: boolean;
  /** No lesson or quiz for a week or more. This says nothing about how hard the work is. */
  away: { days: number | null } | null;
};
export type ClassWithPupils = { id: string; name: string; subject: string; pupils: ClassPupil[] };

const percent = (share: number) => Math.round(share * 100);

/** The teacher's own classes. The two labels come from the same place as on Home, so the pages agree. */
export async function classesWithPupils(teacherId: string, schoolId: string): Promise<ClassWithPupils[]> {
  const classes = await buildTeacherClassPerformance(teacherId, schoolId);
  if (classes.length === 0) return [];
  const classId = { in: classes.map((row) => row.classId) };
  const [enrollments, finished, quizzes] = await Promise.all([
    prisma.enrollment.findMany({ where: { classId }, select: { classId: true, Student: { select: { id: true, user: { select: { id: true, name: true } } } } } }),
    prisma.studentProgress.findMany({ where: { completedAt: { not: null }, scheduledWork: { classId } }, select: { studentId: true, scheduledWorkId: true, scheduledWork: { select: { classId: true } } } }),
    prisma.assessmentAttempt.findMany({ where: { schoolId, classId, source: "student.lesson.quiz.submit", score: { not: null } }, select: { classId: true, studentId: true, score: true }, orderBy: { attemptedAt: "desc" } }),
  ]);
  // StudentProgress names the pupil by user id, quizzes by student id.
  const lessons = new Map<string, Set<string>>(), scores = new Map<string, number[]>();
  for (const row of finished) { const key = `${row.scheduledWork.classId}:${row.studentId}`; lessons.set(key, (lessons.get(key) ?? new Set()).add(row.scheduledWorkId)); }
  for (const row of quizzes) { const key = `${row.classId}:${row.studentId}`; scores.set(key, [...(scores.get(key) ?? []), row.score!]); }

  return classes.map((cls) => {
    const hard = new Set(cls.findingItHard.map((row) => row.studentId)), away = new Map(cls.notStartedOrAway.map((row) => [row.studentId, row.daysSinceActivity]));
    const pupils = enrollments.filter((row) => row.classId === cls.classId).map(({ Student }) => {
      const taken = scores.get(`${cls.classId}:${Student.id}`) ?? [];
      return {
        studentId: Student.id, name: Student.user.name?.trim() || "Name not set", lessonsFinished: lessons.get(`${cls.classId}:${Student.user.id}`)?.size ?? 0,
        lastQuiz: taken.length ? percent(taken[0]) : null, quizAverage: taken.length ? percent(taken.reduce((sum, score) => sum + score, 0) / taken.length) : null,
        findingItHard: hard.has(Student.id), away: away.has(Student.id) ? { days: away.get(Student.id)! } : null,
      };
    });
    const order = (row: ClassPupil) => (row.findingItHard ? 0 : row.away ? 1 : 2);
    return { id: cls.classId, name: cls.className, subject: cls.subject, pupils: pupils.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name)) };
  });
}
