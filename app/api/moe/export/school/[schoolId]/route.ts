// route-policy: auth=session; scope=national; authority=elevated; rationale=one line of totals for one school; no line for a pupil, and a result with fewer than five pupils behind it is hidden
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { logDataAccess } from "@/lib/dataAccess/logDataAccess";
import { buildCsv, formatExportDate, logStudentCohortExport, requireMoeExportUser } from "@/lib/moe/exportUtils";
import { enoughPupils } from "@/lib/moe/smallGroups";
import { assertPermission, PERMISSIONS } from "@/lib/permissions";
import { isMoePortalEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

type OfPupil = { studentId: string };
const percent = (share: number) => Math.round(share * 10000) / 100;
/** Nobody behind it: the given word for nothing. One to four pupils: hidden. */
const result = (rows: OfPupil[], nothing: string | number, value: () => number) => {
  const pupils = rows.map((row) => row.studentId);
  return pupils.length === 0 ? nothing : enoughPupils(pupils) ? value() : "Too few pupils to show";
};
const total = (rows: Array<{ _count: { _all: number } }>) => rows.reduce((sum, row) => sum + row._count._all, 0);

export async function GET(_request: Request, { params }: { params: { schoolId: string } }) {
  if (!isMoePortalEnabled()) {
    return NextResponse.json({ error: "MOE portal is disabled" }, { status: 404 });
  }

  try {
    const user = await requireMoeExportUser();
    assertPermission(user, PERMISSIONS.GOVERNANCE_EXPORT_MOE);
    const { schoolId } = params;
    const school = await prisma.school.findUnique({ where: { id: schoolId }, select: { name: true } });
    if (!school) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await logStudentCohortExport({ userId: user.id, schoolId });
    void logDataAccess({ userId: user.id, schoolId, resourceType: "moe_export", resourceId: schoolId, action: "download", scope: "school" });

    const ofSchool = { user: { schoolId } };
    const [pupils, lessons, exams, assignments, attendance, placed, waiting] = await Promise.all([
      prisma.student.count({ where: ofSchool }),
      // StudentProgress names the pupil by user id.
      prisma.studentProgress.groupBy({ by: ["studentId"], where: { completedAt: { not: null }, student: { schoolId, role: "STUDENT" } }, _count: { _all: true } }),
      prisma.examAttempt.findMany({ where: { submittedAt: { not: null }, student: ofSchool }, select: { studentId: true, score: true } }),
      prisma.assignmentSubmission.groupBy({ by: ["studentId"], where: { Student: ofSchool }, _count: { _all: true } }),
      prisma.attendance.groupBy({ by: ["studentId", "status"], where: { student: ofSchool }, _count: { _all: true } }),
      prisma.placementTest.groupBy({ by: ["studentId"], where: { student: ofSchool } }),
      prisma.interventionRecommendation.groupBy({ by: ["studentId"], where: { status: "pending", student: ofSchool } }),
    ]);
    const present = attendance.filter((row) => row.status === "PRESENT" || row.status === "LATE");

    const csv = buildCsv(
      ["School Name", "Pupils", "Lessons Completed", "Avg Exam Score", "Assignments Submitted", "Attendance Rate %", "Pupils With A Placement Test", "Pupils Waiting For Support", "Export Date"],
      [[
        school.name,
        pupils,
        result(lessons, 0, () => total(lessons)),
        result(exams, "", () => percent(exams.reduce((sum, row) => sum + row.score, 0) / exams.length)),
        result(assignments, 0, () => total(assignments)),
        result(attendance, "", () => percent(total(present) / total(attendance))),
        result(placed, 0, () => placed.length),
        result(waiting, 0, () => waiting.length),
        formatExportDate(),
      ]]
    );

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="liberialearn-school-totals-${schoolId}-${formatExportDate()}.csv"`,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Export failed" }, { status: err?.status ?? 500 });
  }
}
