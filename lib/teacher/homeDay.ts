/**
 * The teacher's day for Home: each timetable period with its lesson, and which one is now or next.
 * Display only; the periods and lessons come from the server, already limited to this teacher.
 */
import { describePeriod } from "@/lib/timetable/periodDisplay";

export type HomePeriod = { id: string; classId: string; className: string | null; periodLabel: string; subject: string | null; startTime: string | null; endTime: string | null; assignment: { title: string; contentId: string | null } | null };
export type HomeLesson = { id: string; classId: string; className: string; contentId: string | null; title: string; periodNumber: number | null; startTime: string | null };
export type HomeRow = {
  id: string; classId: string; className: string | null; name: string; subject: string | null; isBreak: boolean; startTime: string | null; endTime: string | null;
  /** "unknown" when the timetable does not give the times needed to tell. */
  state: "now" | "later" | "ended" | "unknown";
  lesson: { title: string; contentId: string | null } | null;
  /** The scheduled lesson placed in this period, when there is one. */
  workId: string | null;
};

export const SCHOOL_TIME = "Africa/Monrovia";
/** Minutes since midnight for "8:00" or "08:00"; null for anything else. */
export function minutes(time: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time?.trim() ?? "");
  return match && Number(match[1]) < 24 && Number(match[2]) < 60 ? Number(match[1]) * 60 + Number(match[2]) : null;
}
export const schoolClock = (now: Date) => minutes(new Intl.DateTimeFormat("en-GB", { timeZone: SCHOOL_TIME, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now))!;

export function homeDay(periods: readonly HomePeriod[], lessons: readonly HomeLesson[], clock: number) {
  const placed = new Set<string>();
  const rows = periods.map((period): HomeRow => {
    const { name, subject, isBreak } = describePeriod(period.periodLabel, period.subject);
    const from = minutes(period.startTime), until = minutes(period.endTime);
    const number = /\bperiod\s*(\d+)/i.exec(name)?.[1];
    const planned = isBreak ? undefined : lessons.find((lesson) => lesson.classId === period.classId &&
      (minutes(lesson.startTime) !== null ? minutes(lesson.startTime) === from : lesson.periodNumber !== null && String(lesson.periodNumber) === number));
    if (planned) placed.add(planned.id);
    const state = from === null ? "unknown" : clock < from ? "later" : until === null ? "unknown" : clock < until ? "now" : "ended";
    return { id: period.id, classId: period.classId, className: period.className, name, subject, isBreak, startTime: period.startTime, endTime: period.endTime, state, workId: planned?.id ?? null,
      lesson: isBreak ? null : period.assignment ?? (planned ? { title: planned.title, contentId: planned.contentId } : null) };
  }).sort((a, b) => (minutes(a.startTime) ?? Infinity) - (minutes(b.startTime) ?? Infinity) || 0);
  const classes = rows.filter((row) => !row.isBreak);
  return {
    rows,
    /** The class being taught now, or else the next one today. */
    main: classes.find((row) => row.state === "now") ?? classes.find((row) => row.state === "later") ?? null,
    withoutLesson: classes.filter((row) => !row.lesson && row.state !== "ended").length,
    /** Lessons planned for today that sit in none of the periods. */
    otherLessons: lessons.filter((lesson) => !placed.has(lesson.id)),
  };
}
