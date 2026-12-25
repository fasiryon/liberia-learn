import { createHash } from "crypto";
import { prisma } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { enoughPupils } from "@/lib/moe/smallGroups";

export type SchoolExportMetrics = {
  schoolId: string;
  schoolName: string;
  county: string;
  district: string;
  totalStudents: number;
  activeStudents: number;
  /** Null when there was nothing to measure. */
  avgLessonCompletionPct: number | null;
  /** Null also when fewer than five pupils took an exam. */
  avgExamScore: number | null;
  placementTestsCompleted: number;
  interventionRatePct: number | null;
  guardianEngagementPct: number | null;
};

/// Minimum cohort size before per-student export rows are suppressed in
/// favor of an aggregate-only summary, to prevent re-identification of
/// individual minors in small schools/classes.
export const MIN_COHORT_SIZE = 5;

function csvEscape(value: string | number): string {
  return `"${String(value).replace(/"/g, '""')}"`;
}

export function buildCsv(headers: string[], rows: Array<Array<string | number>>) {
  return [
    headers.map(csvEscape).join(","),
    ...rows.map((row) => row.map(csvEscape).join(",")),
  ].join("\n");
}

export function formatExportDate(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function anonymizeStudentId(studentId: string, schoolId: string) {
  return createHash("sha256")
    .update(`${schoolId}:${studentId}`, "utf8")
    .digest("hex")
    .slice(0, 12);
}

export async function requireMoeExportUser() {
  const { requireUser } = await import("@/lib/auth");
  const user = await requireUser();
  if (user.role !== "MOE_OFFICIAL" && !user.isPlatformAdmin) {
    throw Object.assign(new Error("Forbidden"), { status: 403 });
  }
  return user;
}

export async function logStudentCohortExport(params: {
  userId: string;
  schoolId: string;
}) {
  await logAudit({
    userId: params.userId,
    action: "moe.export.student-cohort",
    resourceType: "school",
    resourceId: params.schoolId,
  });
}

export async function getSchoolExportMetrics(district?: string) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const schools = await prisma.school.findMany({
    // The list of districts shows the linked district's name, and the typed one only where no district is linked. The file follows it.
    where: district ? { OR: [{ District: { name: district } }, { District: null, district }] } : undefined,
    select: {
      id: true,
      name: true,
      county: true,
      district: true,
      District: {
        select: {
          name: true,
        },
      },
    },
    orderBy: { name: "asc" },
  });

  const metrics = await Promise.all(
    schools.map(async (school) => {
      const [
        totalStudents,
        activeProgressRows,
        completedProgressRows,
        allProgressRows,
        examAttempts,
        placementTestsCompleted,
        interventionCount,
        linkedGuardians,
      ] = await Promise.all([
        prisma.student.count({
          where: { user: { schoolId: school.id } },
        }),
        prisma.auditLog.findMany({
          where: {
            action: "lesson_view",
            createdAt: { gte: thirtyDaysAgo },
            user: {
              role: "STUDENT",
              schoolId: school.id,
            },
          },
          select: { userId: true },
          distinct: ["userId"],
        }),
        prisma.studentProgress.count({
          where: {
            completedAt: { not: null },
            scheduledWork: { class: { schoolId: school.id } },
          },
        }),
        prisma.studentProgress.count({
          where: {
            scheduledWork: { class: { schoolId: school.id } },
          },
        }),
        prisma.examAttempt.findMany({
          where: {
            student: { user: { schoolId: school.id } },
            submittedAt: { not: null },
          },
          select: { score: true, studentId: true },
        }),
        prisma.placementTest.count({
          where: { student: { user: { schoolId: school.id } } },
        }),
        prisma.interventionRecommendation.count({
          where: { schoolId: school.id },
        }),
        prisma.studentGuardian.findMany({
          where: { student: { user: { schoolId: school.id } } },
          select: { studentId: true },
          distinct: ["studentId"],
        }),
      ]);

      const avgLessonCompletionPct =
        allProgressRows > 0
          ? Math.round((completedProgressRows / allProgressRows) * 10000) / 100
          : null;
      const avgExamScore =
        enoughPupils(examAttempts.map((attempt) => attempt.studentId))
          ? Math.round(
              (examAttempts.reduce((sum, attempt) => sum + attempt.score, 0) /
                examAttempts.length) *
                10000
            ) / 100
          : null;
      const interventionRatePct =
        totalStudents > 0
          ? Math.round((interventionCount / totalStudents) * 10000) / 100
          : null;
      const guardianEngagementPct =
        totalStudents > 0
          ? Math.round((linkedGuardians.length / totalStudents) * 10000) / 100
          : null;

      return {
        schoolId: school.id,
        schoolName: school.name,
        county: school.county ?? "Unassigned",
        district: school.District?.name ?? school.district ?? "Unassigned",
        totalStudents,
        activeStudents: activeProgressRows.length,
        avgLessonCompletionPct,
        avgExamScore,
        placementTestsCompleted,
        interventionRatePct,
        guardianEngagementPct,
      } satisfies SchoolExportMetrics;
    })
  );

  return metrics;
}

export function schoolMetricsToCsvRows(metrics: SchoolExportMetrics[], exportDate: string) {
  return metrics.map((row) => [
    row.schoolName,
    row.county,
    row.district,
    row.totalStudents,
    row.activeStudents,
    // An empty cell is not known. 0 is a real result.
    row.avgLessonCompletionPct ?? "",
    row.avgExamScore ?? "",
    row.placementTestsCompleted,
    row.interventionRatePct ?? "",
    row.guardianEngagementPct ?? "",
    exportDate,
  ]);
}
