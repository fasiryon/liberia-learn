export type DayState = "HERE" | "LATE" | "EXCUSED" | "AWAY";
export const DAY_WORDS: Record<DayState, string> = { HERE: "In school", LATE: "Came late", EXCUSED: "Away, the school knows", AWAY: "Away" };
export type AttendanceDay = { date: string; state: DayState; classId: string };
type Row = { date: Date | string; status: string; classId: string };

/**
 * One answer for each day from the register. A child may be marked in several classes: being seen in one is
 * enough to have been in school, and "the school knows" is said only when nothing else was marked.
 * A day with no mark is not in the list. It is never counted as away.
 */
export function attendanceDays(rows: readonly Row[]): AttendanceDay[] {
  const byDate = new Map<string, Row[]>();
  for (const row of rows) { const date = new Date(row.date).toISOString().slice(0, 10); byDate.set(date, [...(byDate.get(date) ?? []), row]); }
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, marks]) => {
    const has = (status: string) => marks.find((mark) => mark.status === status);
    const [state, mark] = has("PRESENT") ? ["HERE" as const, has("PRESENT")!] : has("LATE") ? ["LATE" as const, has("LATE")!] : has("ABSENT") ? ["AWAY" as const, has("ABSENT")!] : ["EXCUSED" as const, marks[0]];
    return { date, state, classId: mark.classId };
  });
}

/** The most marked days in a row that a child was away without the school knowing. */
export function longestAway(days: readonly AttendanceDay[]): number {
  let run = 0, longest = 0;
  for (const day of days) { run = day.state === "AWAY" ? run + 1 : 0; longest = Math.max(longest, run); }
  return longest;
}

/** Liberia keeps the same time as UTC, and the register stores a day as its first moment. */
export const dayOf = (now: Date) => now.toISOString().slice(0, 10);
export const isSchoolDay = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() % 6 !== 0;
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const longDate = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date.slice(0, 10)}T00:00:00Z`));
