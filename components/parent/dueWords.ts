import { addDays, longDate } from "@/lib/guardian/childAttendance";

export function dueWords(dueAt: string | null, today: string): string {
  if (!dueAt) return "No date to hand in";
  const date = dueAt.slice(0, 10), said = date === today ? "today" : date === addDays(today, 1) ? "tomorrow" : longDate(date);
  return `${date < today ? "was due" : "due"} ${said}`;
}
