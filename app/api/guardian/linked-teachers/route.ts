// route-policy: auth=session; scope=record; authority=guardian-link; rationale=Lists the present teachers of the signed-in guardian's linked children.
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { demoGradeAllows } from "@/lib/demo/gradeRule";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireRole("GUARDIAN");

    const links = await prisma.studentGuardian.findMany({
      where: { guardianId: user.id },
      select: {
        studentId: true,
        student: { select: { currentGrade: true, user: { select: { name: true, schoolId: true } } } },
      },
    });

    const studentIds = links.map((l) => l.studentId);

    // No `distinct: ["studentId"]` here — a child enrolled in several classes
    // has several teachers, and the guardian must be able to reach each one.
    const rows = await prisma.enrollment.findMany({
      where: { studentId: { in: studentIds } },
      select: { studentId: true, Class: { select: { teacherId: true, gradeLevel: true, schoolId: true } } },
    });
    // Two children may be in different grades or schools, so each class is held against its own child. An old enrolment
    // stays after a move: a class of another school, or a teacher who has left the school, is not listed.
    const children = new Map(links.map((l) => [l.studentId, l.student]));
    const enrollments = rows.filter((row) => {
      const child = children.get(row.studentId);
      return child && row.Class.schoolId === child.user.schoolId && demoGradeAllows(child.user.schoolId, child.currentGrade, row.Class.gradeLevel);
    });

    const teacherIds = [...new Set(enrollments.map((e) => e.Class.teacherId))];
    const teachers = await prisma.user.findMany({
      where: { id: { in: teacherIds } },
      select: { id: true, name: true, schoolId: true },
    });
    const teacherMap = new Map(teachers.map((t) => [t.id, t]));
    const studentNameMap = new Map(
      links.map((l) => [l.studentId, l.student.user.name ?? "Student"])
    );

    // One recipient per (student, teacher) pair, de-duplicated.
    const seen = new Set<string>();
    const result: Array<{
      studentId: string;
      studentName: string;
      teacherId: string;
      teacherName: string;
    }> = [];
    for (const enrollment of enrollments) {
      const teacherId = enrollment.Class.teacherId;
      const key = `${enrollment.studentId}:${teacherId}`;
      if (seen.has(key)) continue;
      const teacher = teacherMap.get(teacherId);
      if (!teacher || teacher.schoolId !== enrollment.Class.schoolId) continue;
      seen.add(key);
      result.push({
        studentId: enrollment.studentId,
        studentName: studentNameMap.get(enrollment.studentId)!,
        teacherId,
        teacherName: teacher.name ?? "Teacher",
      });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "Internal error" },
      { status: err?.status ?? 500 }
    );
  }
}
