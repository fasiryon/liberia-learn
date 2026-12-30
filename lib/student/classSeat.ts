import { prisma } from "@/lib/db";
import { demoGradeAllows } from "@/lib/demo/gradeRule";

/**
 * The pupil's place in a class, or null when the class is closed to them: not enrolled, a class of another school (an old
 * enrolment stays after a move), or, in the showcase, a class of another grade. Callers answer all three alike.
 */
export async function studentClassSeat(user: { id: string; schoolId?: string | null }, classId: string) {
  if (!user.schoolId) return null;
  const seat = await prisma.enrollment.findFirst({
    where: { classId, Student: { userId: user.id }, Class: { schoolId: user.schoolId } },
    select: { Student: { select: { currentGrade: true } }, Class: { select: { gradeLevel: true } } },
  });
  return seat && demoGradeAllows(user.schoolId, seat.Student.currentGrade, seat.Class.gradeLevel) ? seat : null;
}
