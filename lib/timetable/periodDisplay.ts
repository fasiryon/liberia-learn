/**
 * How a timetable period is named for people. Schools may store the subject in the
 * label ("Period 4 - SOCIAL_STUDIES"); the label's own subject wins over the stored one,
 * which only knows a few subject names. Display only: nothing here decides access.
 */
export const isBreakPeriod = (label: string | null | undefined) => /break|lunch|recess|assembly/i.test(label ?? "");

export function describePeriod(label: string, subject: string | null | undefined): { name: string; subject: string | null; isBreak: boolean } {
  const parts = /^\s*(.+?)\s+-\s+([A-Z][A-Z_]+)\s*$/.exec(label);
  const name = parts ? parts[1] : label.trim();
  if (isBreakPeriod(name)) return { name, subject: null, isBreak: true };
  return { name, subject: parts?.[2] ?? subject ?? null, isBreak: false };
}

const twelveHour = (value: string) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
  const hours = Number(match[1]);
  return `${hours % 12 || 12}:${match[2]} ${hours >= 12 ? "PM" : "AM"}`;
};

/** "08:00-08:45" → "8:00 AM – 8:45 AM". Anything else is shown as it came. */
export function clockRange(range: string | null | undefined) {
  if (!range) return null;
  const times = range.split("-").map(twelveHour);
  return times.length <= 2 && times.every(Boolean) ? times.join(" – ") : range;
}
