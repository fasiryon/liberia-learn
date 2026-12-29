import { prisma } from "@/lib/db";
import { demoGradeClasses } from "@/lib/demo/gradeRule";

/**
 * The classes a child has now. An old enrolment stays after a move, so a class counts only in the child's present school,
 * and in the showcase only in the child's own grade. A child without a school has no classes.
 */
export const presentClasses = (schoolId: string | null | undefined, grade: number | null | undefined) =>
  ({ ...demoGradeClasses(schoolId, grade), schoolId: schoolId ?? "" });

/** For a parent's reader that knows only which child it is. The caller has checked that the child is linked to the parent. */
export async function childPresentClasses(studentId: string) {
  const child = await prisma.student.findUnique({ where: { id: studentId }, select: { currentGrade: true, user: { select: { schoolId: true } } } });
  return presentClasses(child?.user.schoolId, child?.currentGrade);
}
