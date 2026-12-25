import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { SignInCards } from "@/components/staff/SignInCards";

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function CredentialCardPage({ searchParams }: PageProps) {
  const admin = await requireRole("ADMIN");
  const params = await searchParams;
  const userId = Array.isArray(params.userId) ? params.userId[0] : params.userId;

  if (!admin.schoolId || !userId) {
    redirect("/admin");
  }

  const user = await prisma.user.findFirst({
    where: { id: userId, schoolId: admin.schoolId, role: { in: ["STUDENT", "TEACHER"] } },
    select: {
      name: true,
      email: true,
      loginId: true,
      role: true,
      school: { select: { name: true } },
    },
  });

  if (!user) {
    redirect("/admin");
  }

  const schoolName = user.school?.name ?? "LiberiaLearn";
  const loginId = user.loginId ?? user.email;
  const roleLabel = user.role === "TEACHER" ? "Teacher" : "Student";

  return (
    <main className="min-h-screen bg-white p-4 text-black print:p-0">
      <style>{`
        @media print {
          @page { size: A4; margin: 10mm; }
          body { margin: 0; }
        }
      `}</style>
      <SignInCards card={{ userId, schoolName, name: user.name ?? user.email, loginId, roleLabel }} />
    </main>
  );
}
