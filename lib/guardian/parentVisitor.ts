import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getOptionalUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { CHILD_COOKIE, chosenChild } from "@/lib/guardian/parentNavigation";
import { isGuardianPortalEnabled } from "@/lib/serverFlags";

export type Child = { id: string; userId: string; schoolId: string | null; name: string; first: string; grade: number | null; school: string | null };
/** `children` is null when they could not be read, which is not the same as having none. */
export type ParentVisitor = { id: string; children: Child[] | null; child: Child | null };

/** The signed-in parent and the children linked to them now. It is read again for every page. */
export async function parentVisitor(): Promise<ParentVisitor> {
  const user = await getOptionalUser();
  if (!user || !isGuardianPortalEnabled()) redirect("/login");
  if (user.role !== "GUARDIAN") redirect("/");
  const links = await prisma.studentGuardian.findMany({
    where: { guardianId: user.id }, orderBy: { id: "asc" },
    select: { student: { select: { id: true, userId: true, currentGrade: true, user: { select: { name: true, schoolId: true, school: { select: { name: true } } } } } } },
  }).catch(() => null);
  const children = links && links.map(({ student }) => {
    const name = student.user.name?.trim() || "Your child";
    return { id: student.id, userId: student.userId, schoolId: student.user.schoolId, name, first: name === "Your child" ? name : name.split(/\s+/)[0], grade: student.currentGrade, school: student.user.school?.name ?? null };
  });
  return { id: user.id, children, child: children && chosenChild(children, cookies().get(CHILD_COOKIE)?.value) };
}
