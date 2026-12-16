import { type Weekday } from "@prisma/client";
import { prisma } from "@/lib/db";
import { readSchoolSchedule, scheduleForDay } from "@/lib/timetable/schoolRotation";

// UTC day index (0=Sunday … 6=Saturday) → Weekday enum
const UTC_DAY_TO_WEEKDAY: Record<number, Weekday> = {
  0: "SUNDAY",
  1: "MONDAY",
  2: "TUESDAY",
  3: "WEDNESDAY",
  4: "THURSDAY",
  5: "FRIDAY",
  6: "SATURDAY",
};

const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** Strip time from a Date to get the calendar-day Date (UTC midnight). */
function utcDateOnly(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
}

function weekdayFor(date: Date): Weekday {
  return UTC_DAY_TO_WEEKDAY[date.getUTCDay()];
}

/** Convert "08:30" to "8:30 AM" for student-facing display. */
export function formatTo12Hour(time: string): string {
  const [hStr, mStr] = time.split(":");
  const h = parseInt(hStr, 10);
  const m = mStr ?? "00";
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${ampm}`;
}

export type TimetablePeriod = {
  id: string;
  classId: string;
  periodLabel: string;
  subject: string | null;
  startTime: string | null;
  endTime: string | null;
  /** Stable teacher identity; display names are re-checked against current school authority by callers that cache. */
  teacherId: string | null;
  teacherName: string | null;
  assignment: {
    id: string;
    title: string;
    contentId: string | null;
    lessonUrl: string | null;
    instructions: string | null;
  } | null;
};

export type TimetableForDay = {
  configured: boolean;
  date: string;
  dayName: string;
  periods: TimetablePeriod[];
  /** CONFIGURATION_UNAVAILABLE: a block-scheduled class has no usable rotation today, so none of its blocks are shown. */
  scheduleStatus?: "OK" | "CONFIGURATION_UNAVAILABLE";
};

export type TeacherTimetablePeriod = {
  id: string;
  classId: string;
  className: string | null;
  periodLabel: string;
  subject: string;
  startTime: string | null;
  endTime: string | null;
  room: string | null;
  assignment: {
    id: string;
    title: string;
    contentId: string | null;
    instructions: string | null;
  } | null;
};

function sortByStartTime<T extends { startTime: string | null }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    if (!a.startTime && !b.startTime) return 0;
    if (!a.startTime) return 1;
    if (!b.startTime) return -1;
    return a.startTime.localeCompare(b.startTime);
  });
}

/**
 * Returns the timetable for a student on a given date.
 * Uses the student's own-school class enrollments to find matching timetable slots.
 * Returns null (no timetable configured) if the student has no enrollments
 * or no timetable entries exist for their classes on that weekday.
 * A teacher name is projected only for a teacher of the learner's school.
 */
export async function getTimetableForStudent(
  studentId: string,
  date: Date,
  schoolId: string | null | undefined
): Promise<TimetableForDay | null> {
  if (!schoolId) return null;
  const weekday = weekdayFor(date);
  const dateOnly = utcDateOnly(date);

  const enrollments = await prisma.enrollment.findMany({
    where: { studentId, Class: { schoolId } },
    select: { classId: true },
  });

  if (enrollments.length === 0) return null;
  const classIds = enrollments.map((e) => e.classId);

  const slots = await prisma.timetable.findMany({
    where: { schoolId, classId: { in: classIds }, class: { schoolId }, dayOfWeek: weekday },
    include: {
      teacher: { select: { id: true, name: true, schoolId: true } },
      assignments: {
        where: { assignedDate: dateOnly },
        select: {
          id: true,
          title: true,
          curriculumContentId: true,
          instructions: true,
        },
      },
    },
  });

  // The school's scheduling configuration decides block classes (fail closed: never both A and B days).
  const { slots: scheduled, unavailableClassIds } = scheduleForDay(await readSchoolSchedule(prisma, schoolId), slots, date);
  if (unavailableClassIds.length && scheduled.length === 0)
    return { configured: false, date: dateOnly.toISOString().split("T")[0], dayName: DAY_NAMES[date.getUTCDay()], periods: [], scheduleStatus: "CONFIGURATION_UNAVAILABLE" };
  if (scheduled.length === 0) return null;

  const sorted = sortByStartTime(scheduled);

  const periods: TimetablePeriod[] = sorted.map((slot) => {
    const assignment = slot.assignments[0] ?? null;
    return {
      id: slot.id,
      classId: slot.classId,
      periodLabel: slot.periodLabel,
      subject: slot.subject,
      startTime: slot.startTime ?? null,
      endTime: slot.endTime ?? null,
      teacherId: slot.teacher?.id ?? slot.teacherId ?? null,
      teacherName: slot.teacher?.schoolId === schoolId ? slot.teacher.name ?? null : null,
      assignment: assignment
        ? {
            id: assignment.id,
            title: assignment.title,
            contentId: assignment.curriculumContentId ?? null,
            lessonUrl: assignment.curriculumContentId
              ? `/student/lessons/${assignment.curriculumContentId}`
              : null,
            instructions: assignment.instructions ?? null,
          }
        : null,
    };
  });

  return {
    configured: true,
    date: dateOnly.toISOString().split("T")[0],
    dayName: DAY_NAMES[date.getUTCDay()],
    periods,
    scheduleStatus: unavailableClassIds.length ? "CONFIGURATION_UNAVAILABLE" : "OK",
  };
}

/**
 * Returns the timetable for a teacher on a given date (all their slots).
 * Scoped to schoolId to prevent cross-school data leakage.
 */
export async function getTimetableForTeacher(teacherId: string, schoolId: string, date: Date): Promise<TeacherTimetablePeriod[]> {
  return (await getTeacherTimetableDay(teacherId, schoolId, date)).periods;
}

/** As getTimetableForTeacher, plus the classes whose block schedule is unavailable today (shown, never guessed). */
export async function getTeacherTimetableDay(
  teacherId: string,
  schoolId: string,
  date: Date
): Promise<{ periods: TeacherTimetablePeriod[]; unavailableClassIds: string[] }> {
  const weekday = weekdayFor(date);
  const dateOnly = utcDateOnly(date);

  const slots = await prisma.timetable.findMany({
    where: { teacherId, schoolId, dayOfWeek: weekday },
    include: {
      class: { select: { id: true, name: true } },
      assignments: {
        where: { assignedDate: dateOnly },
        select: {
          id: true,
          title: true,
          curriculumContentId: true,
          instructions: true,
        },
      },
    },
  });

  const day = scheduleForDay(await readSchoolSchedule(prisma, schoolId), slots, date);
  const sorted = sortByStartTime(day.slots);

  return { unavailableClassIds: day.unavailableClassIds, periods: sorted.map((slot) => {
    const assignment = slot.assignments[0] ?? null;
    return {
      id: slot.id,
      classId: slot.classId,
      className: slot.class?.name ?? null,
      periodLabel: slot.periodLabel,
      subject: slot.subject,
      startTime: slot.startTime ?? null,
      endTime: slot.endTime ?? null,
      room: slot.room ?? null,
      assignment: assignment
        ? {
            id: assignment.id,
            title: assignment.title,
            contentId: assignment.curriculumContentId ?? null,
            instructions: assignment.instructions ?? null,
          }
        : null,
    };
  }) };
}

/**
 * Assigns (or replaces) a lesson on a timetable slot for a specific date.
 * Validates that the teacher owns this slot at their school.
 */
export async function assignLessonToSlot(
  timetableId: string,
  teacherUserId: string,
  schoolId: string,
  data: {
    assignedDate: Date;
    title: string;
    curriculumContentId: string | null;
    instructions: string | null;
  }
): Promise<{ id: string }> {
  const slot = await prisma.timetable.findFirst({
    where: { id: timetableId, schoolId, teacherId: teacherUserId },
    select: { id: true },
  });

  if (!slot) {
    throw Object.assign(
      new Error(
        "Timetable slot not found or you do not have permission to assign to it."
      ),
      { status: 404 }
    );
  }

  const dateOnly = utcDateOnly(data.assignedDate);

  const assignment = await prisma.timetableAssignment.upsert({
    where: {
      timetableId_assignedDate: {
        timetableId,
        assignedDate: dateOnly,
      },
    },
    create: {
      timetableId,
      curriculumContentId: data.curriculumContentId ?? null,
      assignedById: teacherUserId,
      assignedDate: dateOnly,
      title: data.title,
      instructions: data.instructions ?? null,
    },
    update: {
      curriculumContentId: data.curriculumContentId ?? null,
      title: data.title,
      instructions: data.instructions ?? null,
      updatedAt: new Date(),
    },
    select: { id: true },
  });

  return assignment;
}

/**
 * Removes a lesson assignment from a timetable slot on a specific date.
 */
export async function removeLessonFromSlot(
  timetableId: string,
  teacherUserId: string,
  schoolId: string,
  assignedDate: Date
): Promise<void> {
  const slot = await prisma.timetable.findFirst({
    where: { id: timetableId, schoolId, teacherId: teacherUserId },
    select: { id: true },
  });

  if (!slot) {
    throw Object.assign(
      new Error(
        "Timetable slot not found or you do not have permission to modify it."
      ),
      { status: 404 }
    );
  }

  const dateOnly = utcDateOnly(assignedDate);

  await prisma.timetableAssignment.deleteMany({
    where: { timetableId, assignedDate: dateOnly },
  });
}
