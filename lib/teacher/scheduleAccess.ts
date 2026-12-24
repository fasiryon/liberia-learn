import type { SessionUser } from "@/lib/auth";
import { authorizeClassAccess, isClassAccessAllowed } from "@/lib/authz/classAuthority";
import { prisma } from "@/lib/db";

type Viewer = Pick<SessionUser, "id" | "role" | "schoolId">;

export const NOT_ASSIGNED = {
  error: "You are not assigned to this class for this subject. Your school's administrator can assign you.",
} as const;

/** Whether this person may add, remove or teach a lesson of this subject in this class. lib/authz/classAuthority decides. */
export async function maySupportLesson(user: Viewer, classId: string, subject?: string | null): Promise<boolean> {
  return isClassAccessAllowed(await authorizeClassAccess(user, { classId, subject, fn: "class.lesson.support" }));
}

/** The subjects this person may add to a class: null for all of them, or a list that may be empty. */
export async function subjectsToAdd(user: Viewer, classId: string): Promise<string[] | null> {
  if (await maySupportLesson(user, classId)) return null;
  const rows = await prisma.teacherAssignment.findMany({
    where: { schoolId: user.schoolId ?? "", teacherId: user.id, classId },
    select: { subject: true },
  });
  const allowed = await Promise.all(rows.map((row) => maySupportLesson(user, classId, row.subject)));
  return rows.filter((_row, index) => allowed[index]).map((row) => String(row.subject));
}
