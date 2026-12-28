// app/student/homework/page.tsx
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";

import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { listStudentHomework } from "@/lib/homework/classWork";
import { HomeworkList } from "@/components/student/HomeworkList";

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

  const homework = await listStudentHomework({ id: student.id, schoolId: (session.user as any).schoolId, currentGrade: student.currentGrade });

  return <HomeworkList homework={homework} />;
}
