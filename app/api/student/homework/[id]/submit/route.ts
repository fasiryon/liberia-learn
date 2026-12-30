// app/api/student/homework/[id]/submit/route.ts
// route-policy: auth=session; scope=tenant; authority=class-enrollment; rationale=a student may submit only homework for a class they are enrolled in
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { HOMEWORK_MARKED, recordHomeworkSubmission } from "@/lib/homework/recordSubmission";
import { sendPushToUser } from "@/lib/push/sendPush";
import { getTeacherAlertPref } from "@/lib/alert-prefs";

type RouteContext = {
  params: { id: string };
};

export async function POST(req: Request, context: RouteContext) {
  try {
    const user = await requireRole("STUDENT");

    const student = await prisma.student.findFirst({
      where: { userId: user.id },
    });

    if (!student) {
      return NextResponse.json(
        { error: "Student profile not found" },
        { status: 404 }
      );
    }

    const homeworkId = context.params.id;

    const homework = await prisma.homework.findFirst({
      where: {
        id: homeworkId,
        Class: { schoolId: user.schoolId, enrollments: { some: { studentId: student.id } } },
      },
    });

    if (!homework) {
      return NextResponse.json(
        { error: "Homework not found" },
        { status: 404 }
      );
    }

    const questions = Array.isArray(homework.questions)
      ? (homework.questions as any[])
      : [];

    const formData = await req.formData();
    const answers: string[] = questions.map((_: any, index: number) => {
      const value = formData.get(`answer-${index}`);
      return typeof value === "string" ? value : "";
    });

    const saved = await recordHomeworkSubmission({ homeworkId, studentId: student.id, pupil: { schoolId: user.schoolId, currentGrade: student.currentGrade }, answers });
    if (!saved.ok) return NextResponse.json(HOMEWORK_MARKED, { status: 409 });

    // Fire-and-forget push alert to teacher
    void (async () => {
      try {
        const hw = await prisma.homework.findUnique({
          where: { id: homeworkId },
          select: { title: true, createdById: true },
        });
        if (!hw) return;
        const pref = await getTeacherAlertPref(hw.createdById);
        if (!pref.alertNewSubmission) return;
        await sendPushToUser(hw.createdById, {
          title: "New Submission",
          body: `A student submitted "${hw.title}"`,
          url: `/teacher/assignments`,
        });
      } catch {
        // Best-effort — never block the response
      }
    })();

    // After submit, send them back to the same homework page
    return NextResponse.redirect(
      new URL(`/assignments/${homeworkId}`, req.url)
    );
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403 || err?.status === 404) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("Homework submit error:", err);
    return NextResponse.json(
      { error: "Failed to submit homework" },
      { status: 500 }
    );
  }
}
