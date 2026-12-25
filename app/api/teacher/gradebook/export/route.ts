// route-policy: auth=session; scope=tenant; authority=class-teacher-or-school-admin; rationale=own-school CSV export includes only teacher-verified official scores
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { legacyAssignmentScoreAuthority } from "@/lib/academic-records/v2/gradeCalculation";

import { loadClassHomework } from "@/lib/homework/classWork";
import { averagePercent } from "@/lib/assignments/marks";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireRole("TEACHER", "ADMIN");
    if (!user.schoolId) {
      return NextResponse.json({ error: "School context required" }, { status: 400 });
    }

    const { searchParams } = new URL(req.url);
    const classId = searchParams.get("classId");
    if (!classId) {
      return NextResponse.json({ error: "classId is required" }, { status: 400 });
    }

    const classWhere =
      user.role === "ADMIN"
        ? { id: classId, schoolId: user.schoolId }
        : { id: classId, schoolId: user.schoolId, teacherId: user.id };

    const targetClass = await prisma.class.findFirst({
      where: classWhere,
      select: { id: true, name: true },
    });
    if (!targetClass) {
      return NextResponse.json({ error: "Class not found or access denied" }, { status: 403 });
    }

    const [enrollments, assignments] = await Promise.all([
      prisma.enrollment.findMany({
        where: { classId },
        include: { Student: { select: { id: true, user: { select: { name: true } } } } },
        orderBy: { Student: { user: { name: "asc" } } },
      }),
      prisma.assignment.findMany({
        where: { classId },
        select: { id: true, title: true, points: true },
        orderBy: { createdAt: "asc" },
      }),
    ]);

    const studentIds = enrollments.map((e) => e.Student.id);
    const assignmentIds = assignments.map((a) => a.id);

    const submissions =
      assignmentIds.length > 0 && studentIds.length > 0
        ? await prisma.assignmentSubmission.findMany({
            where: { assignmentId: { in: assignmentIds }, studentId: { in: studentIds } },
            select: { studentId: true, assignmentId: true, score: true, gradedAt: true, gradedBy: true, teacherApproved: true, autoReleasedAt: true, aiGrade: true },
          })
        : [];

    const submissionMap = new Map(
      submissions.map((s) => [`${s.studentId}:${s.assignmentId}`, s])
    );

    const { homework, homeworkMarks } = await loadClassHomework({ classId, schoolId: user.schoolId, studentIds });
    const homeworkMark = new Map(homeworkMarks.map((m) => [`${m.studentId}:${m.homeworkId}`, m.mark]));

    const headerRow = [
      "Student",
      ...assignments.map((a) => `"${a.title.replace(/"/g, '""')} (out of ${a.points})"`),
      "Assignment average (%)",
      // Homework is shown beside the assignments and never counted in their average.
      ...(homework.length > 0 ? [...homework.map((hw) => `"Homework: ${hw.title.replace(/"/g, '""')}"`), "Homework average (%)"] : []),
    ];

    const rows = enrollments.map((e) => {
      const scores = assignments.map((a) => {
        const s = submissionMap.get(`${e.Student.id}:${a.id}`);
        return s && legacyAssignmentScoreAuthority(s) === "TEACHER" ? s.score : null;
      });
      const average = averagePercent(scores.map((score, i) => ({ score, points: assignments[i].points })));
      const avg = average === null ? null : Math.round(average);
      const name = `"${(e.Student.user.name ?? "Unknown").replace(/"/g, '""')}"`;
      const marks = homework.map((hw) => homeworkMark.get(`${e.Student.id}:${hw.id}`) ?? null);
      const marked = marks.filter((m): m is number => m !== null);
      const homeworkCells = homework.length > 0
        ? [...marks.map((m) => (m !== null ? String(m) : "")), marked.length > 0 ? String(Math.round(marked.reduce((a, b) => a + b, 0) / marked.length)) : ""]
        : [];
      return [name, ...scores.map((s) => (s !== null ? String(s) : "")), avg !== null ? String(avg) : "", ...homeworkCells].join(",");
    });

    const dateStr = new Date().toISOString().slice(0, 10);
    const safeName = targetClass.name.replace(/[^a-zA-Z0-9-_]/g, "_");
    const csv = [headerRow.join(","), ...rows].join("\n");

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="gradebook-${safeName}-${dateStr}.csv"`,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Export failed";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
