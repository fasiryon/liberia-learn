import { redirect } from "next/navigation";

import { getOptionalUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { demoGradeClasses } from "@/lib/demo/gradeRule";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

export const dynamic = "force-dynamic";

// The sidebar links here; the leaderboard itself is per class, so send the
// student to their own class board (enrollment-checked again by the API).
export default async function StudentLeaderboardIndexPage() {
  const user = await getOptionalUser();
  if (!user) redirect("/login");
  if (user.role !== "STUDENT") redirect("/");

  const student = await prisma.student.findUnique({ where: { userId: user.id }, select: { id: true, currentGrade: true } });
  const enrollment = student && await prisma.enrollment.findFirst({
    where: { studentId: student.id, Class: { ...demoGradeClasses(user.schoolId, student.currentGrade), schoolId: user.schoolId ?? undefined } },
    orderBy: { id: "asc" },
    select: { classId: true },
  });

  if (enrollment) redirect(`/student/leaderboard/${enrollment.classId}`);

  return (
    <main className="home" aria-labelledby="board-heading">
      <header className="home-top"><h1 id="board-heading">Leaderboard</h1></header>
      <div className="home-panel"><p>You are not in a class yet, so there is no class leaderboard to show. Ask your teacher to add you to a class.</p>
        <InteractiveButton href="/student/today">Back to today</InteractiveButton></div>
    </main>
  );
}
