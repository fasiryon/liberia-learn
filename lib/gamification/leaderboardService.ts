import { prisma } from "@/lib/db";

export type LeaderboardEntry = {
  studentId: string;
  firstName: string;
  score: number;
  lessonsCompleted: number;
  quizAvg: number;
  rank: number;
};

export type LeaderboardResult = {
  classId: string;
  schoolId: string;
  weekStart: string;
  entries: LeaderboardEntry[];
};

function getWeekStart(): Date {
  const now = new Date();
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // Monday
  weekStart.setHours(0, 0, 0, 0);
  return weekStart;
}

export async function buildWeeklyLeaderboard(
  classId: string,
  schoolId: string
): Promise<LeaderboardResult> {
  const weekStart = getWeekStart();
  const classroom = await prisma.class.findFirst({
    where: { id: classId, schoolId }, select: { id: true },
  });
  if (!classroom) throw Object.assign(new Error("Leaderboard class is unavailable in this school"), { status: 403 });

  const enrollments = await prisma.enrollment.findMany({
    where: { classId, Class: { schoolId }, Student: { deletedAt: null, user: { schoolId, role: "STUDENT" } } },
    select: {
      Student: {
        select: {
          id: true,
          userId: true,
          user: { select: { name: true } },
        },
      },
    },
  });

  const entries: LeaderboardEntry[] = [];

  for (const e of enrollments) {
    const streak = await prisma.studentStreak.findUnique({
      where: { studentId: e.Student.userId },
      select: { optOut: true },
    });
    if (streak?.optOut) continue;

    const [lessonsCompleted, attempts] = await Promise.all([
      prisma.learningEvent.count({
        where: {
          userId: e.Student.userId, schoolId, classId,
          eventType: "lesson.completed",
          createdAt: { gte: weekStart },
        },
      }),
      prisma.assessmentAttempt.findMany({
        where: {
          userId: e.Student.userId,
          schoolId, classId,
          createdAt: { gte: weekStart },
        },
        select: { score: true, maxScore: true },
      }),
    ]);

    // Missing grades and invalid scales are not zero evidence. Keep the
    // established unit scale for legacy null maxima; refuse nonfinite reads
    // from the database rather than persisting a fabricated ranking.
    const validAttempts = attempts.filter(attempt => {
      const maximum = attempt.maxScore ?? 1;
      return attempt.score !== null && Number.isFinite(attempt.score) &&
        Number.isFinite(maximum) && maximum > 0 && attempt.score >= 0 && attempt.score <= maximum;
    });
    const quizAvg =
      validAttempts.length > 0
        ? (validAttempts.reduce(
            (sum, attempt) => sum + attempt.score! / (attempt.maxScore ?? 1),
            0
          ) /
            validAttempts.length) *
          100
        : 0;

    const score = (lessonsCompleted as number) * 10 + quizAvg * 0.5;
    entries.push({
      studentId: e.Student.userId,
      firstName: (e.Student.user.name ?? "Student").split(" ")[0],
      score: Math.round(score),
      lessonsCompleted: lessonsCompleted as number,
      quizAvg: Math.round(quizAvg),
      rank: 0,
    });
  }

  entries.sort((a, b) => b.score - a.score);
  entries.forEach((entry, i) => {
    entry.rank = i + 1;
  });

  await prisma.weeklyLeaderboard.upsert({
    where: { classId_weekStart: { classId, weekStart } },
    create: { classId, schoolId, weekStart, entries: entries as any },
    update: { entries: entries as any },
  });

  return {
    classId,
    schoolId,
    weekStart: weekStart.toISOString(),
    entries,
  };
}
