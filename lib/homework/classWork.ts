import { prisma } from "@/lib/db";
import { demoGradeClasses } from "@/lib/demo/gradeRule";

/** One homework as its student sees it. The shape matches an assignment row, so one list can hold both. */
export type StudentHomework = {
  kind: "HOMEWORK"; id: string; title: string; subject: string; classId: string; className: string;
  scheduledWorkId: string | null; contentId: string | null; dueAt: string | null; createdAt: string; isOverdue: boolean;
  submission: { id: string; turnedInAt: string; score: number | null } | null;
};

/** A student's homework: their own classes, in their own school. Only a teacher's mark is a mark; an AI score is never sent. */
export async function listStudentHomework(student: { id: string; schoolId: string | null | undefined; currentGrade: number | null | undefined }): Promise<StudentHomework[]> {
  if (!student.schoolId) return [];
  const rows = await prisma.homework.findMany({
    where: { Class: { schoolId: student.schoolId, enrollments: { some: { studentId: student.id } }, ...demoGradeClasses(student.schoolId, student.currentGrade) } },
    select: {
      id: true, title: true, dueAt: true, createdAt: true, scheduledWorkId: true, contentId: true,
      Class: { select: { id: true, name: true, subject: true } },
      submissions: { where: { studentId: student.id }, take: 1, select: { id: true, submittedAt: true, teacherScore: true } },
    },
    orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
  });
  const now = Date.now();
  return rows.map((row) => {
    const sent = row.submissions[0] ?? null;
    return {
      kind: "HOMEWORK", id: row.id, title: row.title, subject: String(row.Class.subject), classId: row.Class.id, className: row.Class.name,
      scheduledWorkId: row.scheduledWorkId, contentId: row.contentId, dueAt: row.dueAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString(),
      isOverdue: !sent && row.dueAt !== null && row.dueAt.getTime() < now,
      submission: sent ? { id: sent.id, turnedInAt: sent.submittedAt.toISOString(), score: sent.teacherScore } : null,
    };
  });
}

/** A class's homework for the gradebook. A mark is null when the work was handed in and still needs marking. */
export async function loadClassHomework(input: { classId: string; schoolId: string; studentIds: string[] }) {
  const rows = await prisma.homework.findMany({
    where: { classId: input.classId, Class: { schoolId: input.schoolId } },
    select: {
      id: true, title: true, dueAt: true,
      submissions: { where: { studentId: { in: input.studentIds } }, select: { studentId: true, teacherScore: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return {
    homework: rows.map((row) => ({ id: row.id, title: row.title, dueAt: row.dueAt?.toISOString() ?? null })),
    homeworkMarks: rows.flatMap((row) => row.submissions.map((s) => ({ homeworkId: row.id, studentId: s.studentId, mark: s.teacherScore }))),
  };
}
