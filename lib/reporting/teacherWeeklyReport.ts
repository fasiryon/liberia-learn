import { prisma } from "@/lib/db";
import { completionPercent, lessonPeriods } from "@/lib/reporting/lessonPeriods";
import { buildTeacherClassPerformance } from "@/lib/reporting/teacherClassPerformance";

export type ClassWeeklySummary = {
  classId: string;
  className: string;
  overview: string;
  assignmentsSummary: string;
  weakTopicsSummary: string;
  topStudentsSummary: string;
  findingItHardSummary: string;
  notStartedOrAwaySummary: string;
  recommendedActionsSummary: string;
  lessonCount: number;
  /** Null means nothing was due, so there is nothing to measure. */
  lessonCompletionRate: number | null;
  assignmentSubmissionRate: number | null;
  averageQuizScore: number | null;
  weakestLessonTitle: string | null;
  /** Pupil-days absent; null when no attendance was taken. */
  absencesThisWeek: number | null;
  enrolledStudentCount: number;
  weakTopics: string[];
  topStudents: string[];
  studentsFindingItHard: string[];
  studentsNotStartedOrAway: string[];
  recommendedNextWeekActions: string[];
};

export type SavedLessonPlanSummary = {
  id: string;
  lessonTitle: string;
  contentId: string | null;
  classId: string | null;
  subject: string | null;
  plannedDate: string | null;
  weekStart: string | null;
  bindingStatus: string;
  slotType: string | null;
  slotId: string | null;
  createdAt: string;
};

export type TeacherWeeklyReport = {
  teacherId: string;
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
  classes: ClassWeeklySummary[];
  totalLessons: number;
  totalAbsences: number | null;
  overallCompletionRate: number | null;
  savedLessonPlans: SavedLessonPlanSummary[];
};

function formatList(values: string[], fallback: string): string {
  const cleaned = values.map((value) => value.trim()).filter(Boolean);
  if (cleaned.length === 0) return fallback;
  if (cleaned.length === 1) return cleaned[0];
  if (cleaned.length === 2) return `${cleaned[0]} and ${cleaned[1]}`;
  return `${cleaned.slice(0, -1).join(", ")}, and ${cleaned[cleaned.length - 1]}`;
}

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function endOfWeek(weekStart: Date): Date {
  const d = new Date(weekStart);
  d.setUTCDate(d.getUTCDate() + 6);
  d.setUTCHours(23, 59, 59, 999);
  return d;
}

export async function buildTeacherWeeklyReport(
  teacherId: string,
  schoolId: string,
  referenceDate: Date = new Date()
): Promise<TeacherWeeklyReport> {
  const weekStart = startOfWeek(referenceDate);
  const weekEnd = endOfWeek(weekStart);

  const [classes, performanceIntelligence] = await Promise.all([
    prisma.class.findMany({
      where: { teacherId, schoolId },
      select: { id: true, name: true },
    }),
    buildTeacherClassPerformance(teacherId, schoolId),
  ]);

  if (classes.length === 0) {
    return {
      teacherId,
      weekStart: weekStart.toISOString(),
      weekEnd: weekEnd.toISOString(),
      generatedAt: new Date().toISOString(),
      classes: [],
      totalLessons: 0,
      totalAbsences: null,
      overallCompletionRate: null,
      savedLessonPlans: [],
    };
  }

  const performanceByClassId = new Map(
    performanceIntelligence.map((row) => [row.classId, row] as const)
  );
  const classIds = classes.map((c) => c.id);

  const enrollments = await prisma.enrollment.findMany({
    where: { classId: { in: classIds } },
    select: { classId: true, studentId: true },
  });
  const enrolledByClass = new Map<string, number>();
  for (const e of enrollments) {
    enrolledByClass.set(e.classId, (enrolledByClass.get(e.classId) ?? 0) + 1);
  }

  const scheduledWork = await prisma.scheduledWork.findMany({
    where: {
      classId: { in: classIds },
      scheduledDate: { gte: weekStart, lte: weekEnd },
    },
    select: { id: true, classId: true, contentId: true, scheduledDate: true, periodNumber: true, startTime: true, status: true, createdAt: true },
  });
  const weekLessons = lessonPeriods(scheduledWork);
  // Judged only on lessons already reached: a lesson later this week is not an unfinished one.
  const dueBefore = Math.min(weekEnd.getTime() + 1, Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate() + 1));

  const completedWork =
    scheduledWork.length > 0
      ? await prisma.studentProgress.findMany({
          where: {
            scheduledWorkId: { in: scheduledWork.map((s) => s.id) },
            completedAt: { not: null },
          },
          select: { scheduledWorkId: true, studentId: true },
        })
      : [];

  const dueAssignments = await prisma.assignment.findMany({
    where: { classId: { in: classIds }, dueAt: { gte: weekStart, lte: weekEnd } },
    select: { classId: true, submissions: { where: { turnedInAt: { not: null } }, select: { studentId: true } } },
  });

  // Attendance is taken in two places: the daily register and each lesson. A pupil-day counts as absent only when nothing says otherwise.
  const [register, lessonMarks] = await Promise.all([
    prisma.attendance.findMany({
      where: { classId: { in: classIds }, date: { gte: weekStart, lte: weekEnd } },
      select: { classId: true, studentId: true, date: true, status: true },
    }),
    prisma.attendanceRecord.findMany({
      where: { Meeting: { classId: { in: classIds }, startsAt: { gte: weekStart, lte: weekEnd } } },
      select: { studentId: true, status: true, Meeting: { select: { classId: true, startsAt: true } } },
    }),
  ]);
  const absentByClass = new Map<string, Map<string, boolean>>();
  for (const mark of [
    ...register,
    ...lessonMarks.map((row) => ({ classId: row.Meeting.classId, studentId: row.studentId, date: row.Meeting.startsAt, status: row.status })),
  ]) {
    const days = absentByClass.get(mark.classId) ?? new Map<string, boolean>();
    const day = `${mark.studentId}:${mark.date.toISOString().slice(0, 10)}`;
    days.set(day, (days.get(day) ?? true) && mark.status === "ABSENT");
    absentByClass.set(mark.classId, days);
  }

  const savedPlanRows = await (prisma as any).teacherAction
    .findMany({
      where: {
        teacherUserId: teacherId,
        schoolId,
        actionType: "lesson_plan_saved",
        OR: [
          { occurredAt: { gte: weekStart, lte: weekEnd } },
          { classId: { in: classIds } },
        ],
      },
      orderBy: { occurredAt: "desc" },
      take: 25,
    })
    .catch(() => [] as any[]);

  const savedLessonPlans: SavedLessonPlanSummary[] = savedPlanRows
    .map((row: any) => {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>;
      const plannedDate = typeof metadata.plannedDate === "string" ? metadata.plannedDate : null;
      const metadataWeekStart = typeof metadata.weekStart === "string" ? metadata.weekStart : null;
      const inPlannedWeek =
        plannedDate == null ||
        (new Date(`${plannedDate}T00:00:00.000Z`) >= weekStart &&
          new Date(`${plannedDate}T00:00:00.000Z`) <= weekEnd);
      const inCreatedWeek = row.occurredAt >= weekStart && row.occurredAt <= weekEnd;
      if (!inPlannedWeek && !inCreatedWeek) return null;
      return {
        id: row.id,
        lessonTitle:
          typeof metadata.lessonTitle === "string" ? metadata.lessonTitle : "Saved lesson plan",
        contentId: row.contentId ?? null,
        classId: row.classId ?? null,
        subject: row.subject ?? null,
        plannedDate,
        weekStart: metadataWeekStart,
        bindingStatus: typeof metadata.bindingStatus === "string" ? metadata.bindingStatus : "needs_review",
        slotType: typeof metadata.slotType === "string" ? metadata.slotType : null,
        slotId: typeof metadata.slotId === "string" ? metadata.slotId : null,
        createdAt: row.occurredAt.toISOString(),
      };
    })
    .filter((row: SavedLessonPlanSummary | null): row is SavedLessonPlanSummary => Boolean(row));

  const classSummaries: ClassWeeklySummary[] = classes.map((cls) => {
    const enrolled = enrolledByClass.get(cls.id) ?? 0;
    const classLessons = weekLessons.filter((period) => period.classId === cls.id);
    const lessonCount = classLessons.length;
    const performance = performanceByClassId.get(cls.id);
    const lessonCompletionRate = completionPercent(
      classLessons.filter((period) => period.lesson.scheduledDate.getTime() < dueBefore),
      completedWork,
      () => enrolled
    );

    const assignments = dueAssignments.filter((row) => row.classId === cls.id);
    const submissions = assignments.reduce((sum, row) => sum + new Set(row.submissions.map((submission) => submission.studentId)).size, 0);
    const expectedSubmissions = assignments.length * enrolled;
    const assignmentSubmissionRate =
      expectedSubmissions > 0 ? Math.min(100, Math.round((submissions / expectedSubmissions) * 100)) : null;
    const attendanceDays = absentByClass.get(cls.id);
    const absencesThisWeek = attendanceDays ? [...attendanceDays.values()].filter(Boolean).length : null;

    const weakTopics =
      performance?.intelligence?.lowPerformingLessons.map((lesson) => lesson.lessonTitle) ??
      (performance?.strugglingLesson?.lessonTitle ? [performance.strugglingLesson.lessonTitle] : []);
    const topStudents =
      performance?.intelligence?.topPerformers.map((student) => student.name).slice(0, 5) ?? [];
    const studentsFindingItHard = performance?.findingItHard.map((student) => student.name) ?? [];
    const studentsNotStartedOrAway = performance?.notStartedOrAway.map((student) => student.name) ?? [];
    const recommendedNextWeekActions =
      performance?.intelligence?.interventionSuggestions.map((suggestion) => suggestion.label) ??
      [
        lessonCompletionRate !== null && lessonCompletionRate < 70 ? "Use the first lesson for completion catch-up." : null,
        performance?.strugglingLesson ? `Reteach ${performance.strugglingLesson.lessonTitle}.` : null,
      ].filter((action): action is string => Boolean(action));

    const assignmentsSummary =
      assignmentSubmissionRate === null
        ? "No assignment was due this week."
        : `${submissions} of ${expectedSubmissions} assignment${expectedSubmissions === 1 ? "" : "s"} due this week ${submissions === 1 ? "was" : "were"} handed in (${assignmentSubmissionRate}%).`;
    const weakTopicsSummary =
      weakTopics.length > 0
        ? `Weak topics to reteach: ${formatList(weakTopics.slice(0, 3), "none identified")}.`
        : "No weak topic has enough quiz evidence yet; use the next lesson check-in to confirm understanding.";
    const topStudentsSummary =
      topStudents.length > 0
        ? `Highest quiz averages: ${formatList(topStudents.slice(0, 3), "none")}.`
        : "No quiz average of 80% or more yet.";
    const hasQuizResults = performance != null && performance.averageQuizScore !== null;
    const findingItHardSummary = !hasQuizResults
      ? "Not enough work yet. No quiz has been marked."
      : studentsFindingItHard.length > 0
        ? `Below 65% on quizzes: ${formatList(studentsFindingItHard.slice(0, 5), "none")}${studentsFindingItHard.length > 5 ? ` (${studentsFindingItHard.length} in all)` : ""}.`
        : "No student with quiz results is below 65%.";
    const notStartedOrAwaySummary =
      studentsNotStartedOrAway.length > 0
        ? `No work yet, or none for 7 days or more: ${formatList(studentsNotStartedOrAway.slice(0, 5), "none")}${studentsNotStartedOrAway.length > 5 ? ` (${studentsNotStartedOrAway.length} in all)` : ""}.`
        : enrolled > 0 ? "Every student has worked in the last 7 days." : "No students are in this class yet.";
    const recommendedActionsSummary =
      recommendedNextWeekActions.length > 0
        ? `Recommended actions: ${formatList(recommendedNextWeekActions.slice(0, 4), "continue monitoring")}.`
        : "Recommended actions: continue current pacing, monitor completion, and check understanding during the next class.";
    const overview = [
      `${cls.name} has ${lessonCount} scheduled lesson${lessonCount === 1 ? "" : "s"} this week.`,
      lessonCompletionRate === null ? "No lesson has been due yet." : `${lessonCompletionRate}% of the lessons so far are finished.`,
      absencesThisWeek === null ? "No attendance was taken." : `${absencesThisWeek} absence${absencesThisWeek === 1 ? "" : "s"}.`,
    ].join(" ");

    return {
      classId: cls.id,
      className: cls.name,
      overview,
      assignmentsSummary,
      weakTopicsSummary,
      topStudentsSummary,
      findingItHardSummary,
      notStartedOrAwaySummary,
      recommendedActionsSummary,
      lessonCount,
      lessonCompletionRate,
      assignmentSubmissionRate,
      averageQuizScore: performance?.averageQuizScore ?? null,
      weakestLessonTitle: performance?.strugglingLesson?.lessonTitle ?? null,
      absencesThisWeek,
      enrolledStudentCount: enrolled,
      weakTopics,
      topStudents,
      studentsFindingItHard,
      studentsNotStartedOrAway,
      recommendedNextWeekActions,
    };
  });

  const totalLessons = classSummaries.reduce((sum, row) => sum + row.lessonCount, 0);
  const absences = classSummaries.map((row) => row.absencesThisWeek).filter((value): value is number => value !== null);
  const totalAbsences = absences.length > 0 ? absences.reduce((sum, value) => sum + value, 0) : null;
  const overallCompletionRate = completionPercent(
    weekLessons.filter((period) => period.lesson.scheduledDate.getTime() < dueBefore),
    completedWork,
    (classId) => enrolledByClass.get(classId) ?? 0
  );

  return {
    teacherId,
    weekStart: weekStart.toISOString(),
    weekEnd: weekEnd.toISOString(),
    generatedAt: new Date().toISOString(),
    classes: classSummaries,
    totalLessons,
    totalAbsences,
    overallCompletionRate,
    savedLessonPlans,
  };
}
