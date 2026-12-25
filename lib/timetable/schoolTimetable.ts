import { minutes } from "@/lib/teacher/homeDay";
import { clockRange, describePeriod } from "@/lib/timetable/periodDisplay";

export type TimetableEntry = { id: string; classId: string; teacherId: string; subject: string; dayOfWeek: string; periodLabel: string; startTime: string | null; endTime: string | null; room: string | null; teacher: { name: string } | null; class: { name: string } | null };

/** One row for each time of day, in the order of the day. A period with no time comes last. */
export function timetableRows(entries: readonly TimetableEntry[]) {
  const rows = new Map<string, { key: string; name: string; time: string | null; from: number; isBreak: boolean; entries: TimetableEntry[] }>();
  for (const entry of entries) {
    const { name, isBreak } = describePeriod(entry.periodLabel, entry.subject), from = minutes(entry.startTime);
    const key = `${from ?? "-"}|${minutes(entry.endTime) ?? "-"}|${name.toLowerCase()}`;
    const row = rows.get(key) ?? { key, name, time: clockRange([entry.startTime, entry.endTime].filter(Boolean).join("-") || null), from: from ?? Infinity, isBreak, entries: [] };
    row.entries.push(entry); rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => (a.from === b.from ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.from - b.from));
}
