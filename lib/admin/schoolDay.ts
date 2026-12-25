import type { SchoolClass } from "@/lib/admin/classNeeds";
import { prisma } from "@/lib/db";

/** Null always means "not known": it could not be read. A 0 is a real 0. */
export type Finding = { studentId: string; name: string; /** Null when the pupil is in no class for this subject. */ className: string | null; subject: string; why: string };
export type SchoolClasses = { classes: SchoolClass[]; assessed: number | null; findingItHard: Finding[] };
export type SchoolToday = { here: number; away: number; excused: number; marked: number } | null;
export type SchoolHome = {
  schoolName: string | null; pupils: number | null; teachers: number | null; work: SchoolClasses | null; today: SchoolToday; schoolDay: boolean;
  week: Array<{ day: string; percent: number | null }> | null; events: Array<{ id: string; title: string; date: string }> | null;
  setupUnfinished: boolean | null; invites: number | null; flaggedMessages: number | null;
};

const DAY = 86_400_000;
const HERE = new Set(["PRESENT", "LATE"]);
const known = async <T,>(read: () => Promise<T>): Promise<T | null> => { try { return await read(); } catch { return null; } };
const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const isSchoolDay = (day: Date) => day.getUTCDay() % 6 !== 0;
const share = (rows: Array<{ status: string; _count: { _all: number } }>) => {
  const all = rows.reduce((sum, row) => sum + row._count._all, 0);
  return all === 0 ? null : Math.round((rows.filter((row) => HERE.has(row.status)).reduce((sum, row) => sum + row._count._all, 0) / all) * 100);
};

/** Every class of one school with its teacher, its attendance and results from assessed work only. */
export async function schoolClasses(schoolId: string, now = new Date()): Promise<SchoolClasses> {
  const today = dayStart(now), month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const rows = await prisma.class.findMany({
    where: { schoolId }, orderBy: { name: "asc" },
    select: {
      id: true, name: true, subject: true, Teacher: { select: { name: true, email: true } }, teacherAssignments: { select: { teacher: { select: { name: true, email: true } } }, orderBy: { isPrimary: "desc" }, take: 1 },
      enrollments: { select: { studentId: true, Student: { select: { user: { select: { name: true } } } } } },
      _count: { select: { scheduledWork: { where: { isDelivered: true, scheduledDate: { gte: month } } } } },
    },
  });
  const ids = rows.map((row) => row.id), pupils = [...new Set(rows.flatMap((row) => row.enrollments.map((entry) => entry.studentId)))];
  const [attendance, profiles] = await Promise.all([
    known(async () => ids.length === 0 ? [] : await prisma.attendance.groupBy({ by: ["classId", "date", "status"], where: { schoolId, classId: { in: ids }, date: { gte: new Date(today.getTime() - 30 * DAY), lte: today } }, _count: { _all: true } })),
    // A profile that was never assessed says nothing about the pupil.
    known(async () => pupils.length === 0 ? [] : await prisma.studentMasteryProfile.findMany({ where: { studentId: { in: pupils }, lastAssessedAt: { not: null } }, select: { studentId: true, subject: true, currentScore: true, masteryState: true, proficiencyState: true } })),
  ]);
  // Kept for each subject, so a class shows results in its own subject only.
  const scores = new Map<string, number[]>(), scoreKey = (studentId: string, subject: unknown) => `${studentId}:${String(subject)}`;
  for (const row of profiles ?? []) { const key = scoreKey(row.studentId, row.subject); scores.set(key, [...(scores.get(key) ?? []), row.currentScore]); }
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

  const findings = new Map<string, Finding>();
  for (const row of profiles ?? []) {
    const falling = row.masteryState === "DECAYING";
    if (findings.has(row.studentId) || (!falling && row.proficiencyState !== "BELOW_PROFICIENT")) continue;
    const own = rows.filter((entry) => entry.enrollments.some((pupil) => pupil.studentId === row.studentId));
    const cls = own.find((entry) => String(entry.subject) === String(row.subject)) ?? null;
    if (own.length) findings.set(row.studentId, { studentId: row.studentId, className: cls && cls.name, subject: String(row.subject), why: falling ? "Results are going down" : "Below the level for the grade",
      name: own[0].enrollments.find((pupil) => pupil.studentId === row.studentId)!.Student.user.name?.trim() || "Name not set" });
  }
  return {
    assessed: profiles && new Set(profiles.map((row) => row.studentId)).size, findingItHard: [...findings.values()],
    classes: rows.map((row) => {
      const own = (attendance ?? []).filter((entry) => entry.classId === row.id), results = row.enrollments.flatMap((pupil) => { const found = scores.get(scoreKey(pupil.studentId, row.subject)); return found ? [mean(found)] : []; });
      const teacher = row.Teacher ?? row.teacherAssignments?.[0]?.teacher ?? null;
      return {
        id: row.id, name: row.name, subject: String(row.subject), teacher: teacher && (teacher.name?.trim() || teacher.email), pupils: row.enrollments.length, lessonsThisMonth: row._count.scheduledWork,
        average: results.length ? Math.round(mean(results) * 100) : null, attendance30: share(own),
        markedToday: attendance && own.filter((entry) => entry.date.getTime() === today.getTime()).reduce((sum, entry) => sum + entry._count._all, 0),
      };
    }),
  };
}

export async function schoolHome(schoolId: string, now = new Date()): Promise<SchoolHome> {
  const today = dayStart(now);
  const days = Array.from({ length: 7 }, (_, back) => new Date(today.getTime() - (7 - back) * DAY)).filter(isSchoolDay);
  const [school, pupils, teachers, work, marks, week, events, setup, invites, flaggedMessages] = await Promise.all([
    known(() => prisma.school.findUnique({ where: { id: schoolId }, select: { name: true, onboardingStep: true } })),
    known(() => prisma.user.count({ where: { schoolId, role: "STUDENT" } })),
    known(() => prisma.user.count({ where: { schoolId, role: "TEACHER" } })),
    known(() => schoolClasses(schoolId, now)),
    known(() => prisma.attendance.findMany({ where: { schoolId, date: today }, select: { studentId: true, status: true } })),
    known(() => prisma.attendance.groupBy({ by: ["date", "status"], where: { schoolId, date: { in: days } }, _count: { _all: true } })),
    known(() => prisma.schoolEvent.findMany({ where: { schoolId, published: true, eventDate: { gte: today } }, orderBy: { eventDate: "asc" }, take: 3, select: { id: true, title: true, eventDate: true } })),
    known(async () => ({ done: (await prisma.schoolOnboarding.findUnique({ where: { schoolId }, select: { completed: true } }))?.completed === true })),
    known(() => prisma.inviteToken.count({ where: { schoolId, tokenType: "SSO_INVITE", usedAt: null, expiresAt: { gt: now } } })),
    known(() => prisma.message.count({ where: { flagged: true, flagReviewedAt: null, fromUser: { schoolId } } })),
  ]);
  // A pupil may be marked in several classes. One "here" is enough; "excused" only when nothing else was marked.
  const byPupil = new Map<string, string[]>();
  for (const row of marks ?? []) byPupil.set(row.studentId, [...(byPupil.get(row.studentId) ?? []), row.status]);
  const said = [...byPupil.values()], here = said.filter((row) => row.some((status) => HERE.has(status))).length;
  return {
    schoolName: school?.name ?? null, pupils, teachers, work, schoolDay: isSchoolDay(today),
    today: marks && { marked: said.length, here, away: said.length - here, excused: said.filter((row) => row.every((status) => status === "EXCUSED")).length },
    week: week && days.map((day) => ({ day: day.toISOString(), percent: share(week.filter((row) => row.date.getTime() === day.getTime())) })),
    events: events && events.map((row) => ({ id: row.id, title: row.title, date: row.eventDate.toISOString() })),
    setupUnfinished: setup && school && teachers !== null ? !setup.done && (teachers < 2 || !school.onboardingStep || school.onboardingStep < 5) : null,
    invites, flaggedMessages,
  };
}
