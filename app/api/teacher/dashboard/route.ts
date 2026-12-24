// route-policy: auth=session; scope=tenant; authority=teacher-own-classes-or-school-admin; rationale=a teacher sees only classes they teach and an administrator only their own school
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { buildTeacherClassPerformance } from "@/lib/reporting/teacherClassPerformance";
import { completionPercent, lessonPeriods } from "@/lib/reporting/lessonPeriods";
import { isAdaptiveEngineEnabled } from "@/lib/serverFlags";
import { buildClassIntelligence } from "@/lib/student/adaptiveRecommendations";
import { generateTeacherAlerts, getActiveTeacherAlerts } from "@/lib/intelligence/teacherAlerts";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireRole("TEACHER", "ADMIN");

    const classWhere =
      user.role === "ADMIN"
        ? { schoolId: user.schoolId! }
        : { schoolId: user.schoolId!, teacherId: user.id };

    const classes = await prisma.class.findMany({
      where: classWhere,
      select: { id: true, name: true, subject: true, gradeLevel: true, _count: { select: { enrollments: true } } },
    });
    const school =
      user.schoolId && (prisma as any).school
        ? await prisma.school.findUnique({
            where: { id: user.schoolId },
            select: { code: true, name: true },
          })
        : null;
    const classIds = classes.map((c) => c.id);
    const classPerformance =
      user.role === "TEACHER" && user.schoolId
        ? await buildTeacherClassPerformance(user.id, user.schoolId)
        : [];
    const classIntelligence = user.schoolId
      ? await buildClassIntelligence(classIds, user.schoolId).catch(() => null)
      : null;
    const adaptiveAttempts = isAdaptiveEngineEnabled()
      ? await (prisma as any).studentAdaptiveAttempt.findMany({
          where: {
            student: {
              user: {
                schoolId: user.schoolId!,
              },
            },
          },
          select: {
            studentId: true,
            strandCode: true,
            score: true,
          },
        })
      : [];

    const now = new Date();
    const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const endOfDay = new Date(startOfDay.getTime() + 86400000);

    const todayWork = await prisma.scheduledWork.findMany({
      where: { classId: { in: classIds }, scheduledDate: { gte: startOfDay, lt: endOfDay } },
      include: {
        class: {
          select: {
            id: true,
            name: true,
            teacherId: true,
            Teacher: { select: { name: true } },
          },
        },
        content: {
          select: { payload: true },
        },
      },
      orderBy: { scheduledDate: "asc" },
    });

    // Copies left in one period are one lesson.
    const todayLessons = lessonPeriods(todayWork);

    const todayProgress =
      todayWork.length > 0
        ? await prisma.studentProgress.findMany({
            where: { scheduledWorkId: { in: todayWork.map((work) => work.id) } },
            select: {
              scheduledWorkId: true,
              studentId: true,
              startedAt: true,
              completedAt: true,
              exitTicketScore: true,
            },
          })
        : [];

    // How many pupils are marked today in each class; null when that could not be read.
    const attendanceMarkedToday = await (async () => Object.fromEntries((await prisma.attendance.groupBy({
      by: ["classId"],
      where: { schoolId: user.schoolId!, classId: { in: classIds }, date: startOfDay },
      _count: { _all: true },
    })).map((row) => [row.classId, row._count._all])))().catch(() => null);

    const pupilsByClass = new Map(classes.map((cls) => [cls.id, cls._count?.enrollments ?? 0]));
    const completionRate = completionPercent(todayLessons, todayProgress.filter((row) => row.completedAt), (classId) => pupilsByClass.get(classId) ?? 0);

    const classesWithWork = new Set(todayWork.map((w) => w.classId));
    const classesWithoutLesson = classes
      .filter((c) => !classesWithWork.has(c.id))
      .map((c) => c.name);

    const assignmentsPendingGrading = await prisma.assignmentSubmission.count({
      where: {
        score: null,
        turnedInAt: { not: null },
        Assignment: {
          Class:
            user.role === "ADMIN"
              ? { schoolId: user.schoolId! }
              : { schoolId: user.schoolId!, teacherId: user.id },
        },
      },
    });

    const recentAssignments = await (prisma as any).assignment?.findMany?.({
      where:
        user.role === "ADMIN"
          ? { Class: { schoolId: user.schoolId! } }
          : { Class: { schoolId: user.schoolId!, teacherId: user.id } },
      include: {
        Class: {
          select: {
            enrollments: {
              select: {
                Student: {
                  select: {
                    id: true,
                    user: { select: { name: true, email: true } },
                  },
                },
              },
            },
          },
        },
        submissions: {
          select: { Student: { select: { id: true } }, turnedInAt: true },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 12,
    }).catch(() => []) ?? [];

    const assignmentCompletionGaps = recentAssignments.map((assignment) => {
      const submittedStudentIds = new Set(
        assignment.submissions
          .filter((submission) => submission.turnedInAt)
          .map((submission) => submission.Student.id)
      );
      const affectedStudents = assignment.Class.enrollments
        .filter((enrollment) => !submittedStudentIds.has(enrollment.Student.id))
        .map((enrollment) => ({
          studentId: enrollment.Student.id,
          name:
            enrollment.Student.user.name ??
            enrollment.Student.user.email ??
            "Student",
        }));
      return {
        assignmentId: assignment.id,
        assignmentTitle: assignment.title,
        missedCount: affectedStudents.length,
        affectedStudents,
      };
    });

    const labsPendingReview =
      classIds.length > 0
        ? await prisma.labSession.count({
            where: {
              schoolId: user.schoolId!,
              score: null,
              scheduledWorkId: { in: todayWork.map((work) => work.id) },
            },
          })
        : 0;

    const recentLessons = await prisma.curriculumContent.findMany({
      where: { status: "APPROVED" },
      select: { contentId: true, payload: true, status: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 5,
    });

    const adaptiveGroups = new Map<
      string,
      { studentId: string; strandCode: string; totalScore: number; count: number }
    >();
    for (const attempt of adaptiveAttempts as Array<{
      studentId: string;
      strandCode: string;
      score: number;
    }>) {
      const key = `${attempt.studentId}::${attempt.strandCode}`;
      const current = adaptiveGroups.get(key) ?? {
        studentId: attempt.studentId,
        strandCode: attempt.strandCode,
        totalScore: 0,
        count: 0,
      };
      current.totalScore += attempt.score;
      current.count += 1;
      adaptiveGroups.set(key, current);
    }

    const groupedAdaptive = [...adaptiveGroups.values()].map((entry) => ({
      studentId: entry.studentId,
      strandCode: entry.strandCode,
      averageScore: entry.totalScore / Math.max(entry.count, 1),
    }));
    const gaps = groupedAdaptive.filter((entry) => entry.averageScore < 0.7);
    const studentsWithGaps = new Set(gaps.map((entry) => entry.studentId)).size;
    const avgMasteryScore =
      groupedAdaptive.length > 0
        ? Math.round(
            (groupedAdaptive.reduce((sum, entry) => sum + entry.averageScore, 0) /
              groupedAdaptive.length) *
              100
          ) / 100
        : 0;
    const topWeakStrands = [...gaps]
      .sort((a, b) => a.averageScore - b.averageScore)
      .slice(0, 3)
      .map((entry) => entry.strandCode);

    // Generate teacher alerts from class signals, then fetch active ones
    const atRiskStudents = classPerformance.flatMap((cls) =>
      cls.notStartedOrAway.map((s) => ({
        studentId: s.studentId,
        name: s.name,
        classId: s.classId,
        className: s.className,
        daysSinceActivity: s.daysSinceActivity,
        profileHref: s.profileHref,
      }))
    );

    if (process.env.ENABLE_TEACHER_INTERVENTION_ALERTS?.trim() !== "false") {
      await generateTeacherAlerts(user.id, user.schoolId ?? "", {
        atRiskStudents,
        interventionRecommendations: classIntelligence?.interventionRecommendations ?? [],
        weakLessons: classIntelligence?.weakLessons ?? [],
        pacingSignalSummaries: classIntelligence?.pacingSignalSummaries ?? [],
        weakTopicSequenceSummaries: classIntelligence?.weakTopicSequenceSummaries ?? [],
        classIds,
        assignmentCompletionGaps,
        // No class-average drop here: nothing stores an earlier average to compare with.
      }).catch(() => null);
    }

    const teacherAlerts = user.schoolId
      ? await getActiveTeacherAlerts(user.id, user.schoolId).catch(() => [])
      : [];

    return NextResponse.json({
      scheduledToday: todayLessons.length,
      completionRateToday: completionRate,
      assignmentsPendingGrading,
      labsPendingReview,
      classesWithoutLesson,
      attendanceMarkedToday,
      todayLessons: todayLessons.map(({ lesson: work, ids }) => {
        const rows = todayProgress.filter((row) => ids.includes(row.scheduledWorkId));
        const pupils = (matches: (row: (typeof rows)[number]) => unknown) => new Set(rows.filter(matches).map((row) => row.studentId)).size;
        const scores = rows.map((row) => row.exitTicketScore).filter((score): score is number => typeof score === "number");
        return {
          id: work.id,
          classId: work.classId,
          contentId: work.contentId,
          periodNumber: work.periodNumber ?? null,
          startTime: work.startTime ?? null,
          title: (work.content.payload as any)?.title || work.contentId,
          className: work.class.name,
          teacherName: work.class.Teacher?.name ?? "Teacher",
          durationMinutes: String(work.classFormat ?? "").startsWith("block") ? 90 : 45,
          status: work.isDelivered ? "delivered" : "pending",
          startedCount: pupils((row) => row.startedAt || row.completedAt),
          completedCount: pupils((row) => row.completedAt),
          averageExitTicketScore: scores.length > 0 ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
        };
      }),
      recentLessons: recentLessons.map((l) => ({
        contentId: l.contentId,
        title: (l.payload as any)?.title || l.contentId,
        status: l.status,
        createdAt: l.createdAt,
      })),
      adaptiveStats: {
        studentsWithGaps,
        totalGapsDetected: gaps.length,
        avgMasteryScore,
        topWeakStrands,
      },
      classPerformance,
      classes: classes.map((cls) => ({
        id: cls.id,
        name: cls.name,
        subject: cls.subject,
        gradeLevel: cls.gradeLevel,
      })),
      classIntelligence,
      teacherAlerts,
      teacherName: user.name ?? null,
      schoolCode: school?.code ?? null,
      schoolName: school?.name ?? null,
      schoolId: user.schoolId ?? null,
    });
  } catch (err: any) {
    console.error("[teacher.dashboard.GET]", err);
    return NextResponse.json({ error: err.message }, { status: err?.status || 500 });
  }
}
