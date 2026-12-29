import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";

import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";
import TeacherAssignmentCreateForm from "./TeacherAssignmentCreateForm";

type TeacherAssignmentNewPageProps = {
  searchParams?: Record<string, string | string[] | undefined>;
};

function getFirstValue(value: string | string[] | undefined) {
  return typeof value === "string" ? value : value?.[0];
}

export default async function TeacherAssignmentNewPage({
  searchParams = {},
}: TeacherAssignmentNewPageProps) {
  const user = await requireRole("TEACHER", "ADMIN");

  const classes = await prisma.class.findMany({
    where:
      user.role === "ADMIN"
        ? { schoolId: user.schoolId ?? (user.isPlatformAdmin ? undefined : "") }
        : { schoolId: user.schoolId ?? (user.isPlatformAdmin ? undefined : ""), teacherId: user.id },
    select: {
      id: true,
      name: true,
      subject: true,
    },
    orderBy: [{ name: "asc" }],
  });

  const initialValues = {
    classId: getFirstValue(searchParams.classId) ?? classes[0]?.id ?? "",
    title: getFirstValue(searchParams.title) ?? "",
    description: getFirstValue(searchParams.description) ?? "",
    dueAt: getFirstValue(searchParams.dueAt) ?? "",
    points: getFirstValue(searchParams.points) ?? "100",
    contentId: getFirstValue(searchParams.contentId) ?? "",
    scheduledWorkId: getFirstValue(searchParams.scheduledWorkId) ?? "",
    generationMethod: getFirstValue(searchParams.generationMethod) ?? "manual",
    moeStandardCodes: getFirstValue(searchParams.moeStandardCodes) ?? "",
  };

  return (
    <div className="home">
      <header className="home-top"><div><h1>Create Assignment</h1><p>Create classwork, homework, or quizzes for one of your classes.</p></div></header>
      {classes.length === 0 ? (
        <section className="home-panel"><h2>No classes available</h2><p>A teacher must be assigned to at least one class before creating assignments.</p></section>
      ) : (
        <TeacherAssignmentCreateForm
          classes={classes.map((cls) => ({ id: cls.id, name: cls.name, subject: String(cls.subject) }))}
          initialValues={initialValues}
        />
      )}
    </div>
  );
}
