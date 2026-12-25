import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";

export type AdminVisitor = { id: string; name: string | null; email: string | null; isPlatformAdmin: boolean; schoolId: string | null };

/** The signed-in administrator and their own school. Everybody else is sent away. The school never comes from the address. */
export async function adminVisitor(): Promise<AdminVisitor> {
  const user = (await getServerSession(authOptions))?.user as any;
  if (!user?.id) redirect("/login");
  if (user.role !== "ADMIN") redirect("/");
  const schoolId = (user.schoolId as string | null) ?? (await prisma.user.findUnique({ where: { id: user.id }, select: { schoolId: true } }))?.schoolId ?? null;
  return { id: user.id, name: user.name ?? null, email: user.email ?? null, isPlatformAdmin: user.isPlatformAdmin === true, schoolId };
}
