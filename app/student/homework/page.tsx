// app/student/homework/page.tsx
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import Link from "next/link";

import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";

export default async function StudentHomeworkList() {
  const session = await getServerSession(authOptions);

  if (!session || (session.user as any).role !== "STUDENT") {
    redirect("/login");
  }

  const userId = (session.user as any).id;

  const student = await prisma.student.findUnique({
    where: { userId },
  });

  if (!student) {
    return <div className="p-6 text-red-500">Student not found.</div>;
  }

  const allHomework = await prisma.homework.findMany({
    where: { Class: { schoolId: (session.user as any).schoolId, enrollments: { some: { studentId: student.id } } } },
    orderBy: { createdAt: "desc" },
  });

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] p-6 text-[var(--ll-text)]">
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 data-tour="homework-list" className="text-2xl font-bold">Your Homework</h1>

        <div className="space-y-3">
          {allHomework.length === 0 ? (
            <p className="text-sm text-[var(--ll-text-muted)]">
              No homework assigned yet.
            </p>
          ) : (
            allHomework.map((hw: any) => (
              <Link
                key={hw.id}
                href={`/student/homework/${hw.id}`}
                className="block rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4 hover:border-emerald-500/30"
              >
                <p className="text-lg font-medium">{hw.title}</p>
                <p className="text-sm text-[var(--ll-text-muted)]">
                  {new Date(hw.createdAt).toLocaleDateString()}
                </p>
              </Link>
            ))
          )}
        </div>
      </div>
    </main>
  );
}
