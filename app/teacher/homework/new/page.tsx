// app/teacher/homework/new/page.tsx
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";

import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import NewHomeworkForm from "./NewHomeworkForm";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export default async function NewHomeworkPage() {
  const session = await getServerSession(authOptions);

  if (!session || (session.user as any).role !== "TEACHER") {
    redirect("/login");
  }

  const teacherId = (session.user as any).id as string;

  // Classes this teacher owns
  const classes = await prisma.class.findMany({
    where: { teacherId },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true },
  });

  if (classes.length === 0) {
    return (
      <div className="home">
        <header className="home-top"><h1>Create Homework</h1></header>
        <section className="home-panel"><p>You don&apos;t have any classes yet. Once classes exist, you&apos;ll be able to create homework for them here.</p></section>
      </div>
    );
  }

  return (
    <div className="home">
      <header className="home-top"><h1>Create Homework</h1></header>
      <section className="home-panel staff-narrow"><NewHomeworkForm classes={classes} /></section>
    </div>
  );
}
