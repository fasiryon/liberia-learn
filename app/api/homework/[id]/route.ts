// route-policy: auth=session; scope=record; authority=enrolled-student; rationale=a student opens or answers homework only for a class they are enrolled in; AI marks are left out until a teacher has reviewed them
// app/api/homework/[id]/route.ts
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { demoGradeClasses } from "@/lib/demo/gradeRule";
import { HOMEWORK_MARKED, recordHomeworkSubmission } from "@/lib/homework/recordSubmission";
import { submissionForPupil } from "@/lib/homework/reviewedScore";

export async function GET(
  _req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireUser();

    const student = await prisma.student.findFirst({
      where: { userId: user.id },
    });

    if (!student) {
      return NextResponse.json(
        { error: "Student profile not found" },
        { status: 404 }
      );
    }

    const homework = await prisma.homework.findFirst({
      where: { id: params.id, Class: { ...demoGradeClasses(user.schoolId, student.currentGrade), schoolId: user.schoolId, enrollments: { some: { studentId: student.id } } } },
      include: {
        Class: {
          include: { School: true },
        },
        submissions: {
          where: { studentId: student.id },
          take: 1,
        },
      },
    });

    if (!homework) {
      return NextResponse.json(
        { error: "Homework not found" },
        { status: 404 }
      );
    }

    const rawSubmission = homework.submissions[0] ?? null;

    // Gate AI feedback behind teacher review
    const submission = rawSubmission
      ? {
          ...rawSubmission,
          aiScore: rawSubmission.aiReviewed ? rawSubmission.aiScore : null,
          aiFeedback: rawSubmission.aiReviewed ? rawSubmission.aiFeedback : null,
        }
      : null;

    return NextResponse.json({
      homework: {
        id: homework.id,
        title: homework.title,
        instructions: homework.instructions,
        questions: homework.questions,
        dueAt: homework.dueAt,
        className: homework.Class?.name ?? "",
        schoolName: homework.Class?.School?.name ?? "",
      },
      submission,
      // The page keeps a half-written answer on the device under this pupil's own id.
      pupilId: student.id,
    });
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireUser();

    const student = await prisma.student.findFirst({
      where: { userId: user.id },
    });

    if (!student) {
      return NextResponse.json(
        { error: "Student profile not found" },
        { status: 404 }
      );
    }

    const body = await req.json().catch(() => null);

    if (!body || !Array.isArray(body.answers)) {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 }
      );
    }

    // Verify the student is enrolled in the class that owns this homework
    const homework = await prisma.homework.findFirst({
      where: { id: params.id },
      select: { classId: true },
    });
    if (!homework) {
      return NextResponse.json({ error: "Homework not found" }, { status: 404 });
    }
    const isEnrolled = await prisma.enrollment.findFirst({
      where: { studentId: student.id, classId: homework.classId },
      select: { id: true },
    });
    if (!isEnrolled) {
      return NextResponse.json({ error: "Not enrolled in this class" }, { status: 403 });
    }

    const saved = await recordHomeworkSubmission({ homeworkId: params.id, studentId: student.id, pupil: { schoolId: user.schoolId, currentGrade: student.currentGrade }, answers: body.answers });
    if (!saved.ok) return NextResponse.json(HOMEWORK_MARKED, { status: 409 });

    return NextResponse.json({ success: true, submission: submissionForPupil(saved.submission) });
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403 || err?.status === 404) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
