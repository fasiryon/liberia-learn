/**
 * D-RET pure core: retention-schedule policy liberialearn-retention-schedule/1.0.0 (founder 2026-11-10; spec
 * artifacts/v4-coordination/T1-D-RET-SPEC-20261113.md, CoS-approved 2026-11-13).
 *
 * A timed task becomes due on the first SCHOOL day on or after (completion + delay) CALENDAR days, both in the school's
 * timezone. A school day is a weekday inside a term of the school's active academic year that is not a closure. Due
 * dates and states are computed on read from stored facts and the server clock: no job, no stored state to go stale.
 * A date no term covers yields CALENDAR_MISSING, never a silent due date. Pure: no I/O.
 */
export const RETENTION_SCHEDULE_POLICY_ID = "liberialearn-retention-schedule/1.0.0" as const;
/** The policy minimum delay, in calendar days. */
export const MIN_DELAY_DAYS = 7 as const;
/** School days of grace after the due day before an item is MISSED (CoS 2026-11-13; a default the founder may change). */
export const MISSED_GRACE_SCHOOL_DAYS = 3 as const;
/** How far ahead a due date is searched before the calendar is treated as missing. */
const SEARCH_LIMIT_DAYS = 400;

/** Dates are local school dates, "YYYY-MM-DD". */
export type LocalDate = string;
export type SchoolCalendar = Readonly<{ timezone: string; terms: readonly Readonly<{ start: LocalDate; end: LocalDate }>[]; closures: readonly LocalDate[] }>;
export type ItemState = "SCHEDULED" | "DUE" | "MISSED" | "DONE" | "EXCUSED" | "CALENDAR_MISSING";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A real calendar date in exact "YYYY-MM-DD" form (founder REVISE 2026-11-15: 2026-02-30 is refused; Date.parse would roll it over). */
export function isRealLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}
const assertDate = (d: LocalDate) => { if (!isRealLocalDate(d)) throw new Error(`retention_local_date_invalid:${d}`); return d; };

/** The calendar date of an instant in a timezone. */
export function localDate(instant: Date, timezone: string): LocalDate {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return assertDate(`${get("year")}-${get("month")}-${get("day")}`);
}

/** Calendar arithmetic on local dates (UTC noon avoids any day boundary). */
export function addCalendarDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(`${assertDate(date)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The earliest local date an item may be due: completion date + delay calendar days (delay >= the policy minimum). */
export function minDueDate(completedAt: Date, delayDays: number, timezone: string): LocalDate {
  if (!Number.isInteger(delayDays) || delayDays < MIN_DELAY_DAYS) throw new Error("retention_delay_below_policy_minimum");
  return addCalendarDays(localDate(completedAt, timezone), delayDays);
}

export function isSchoolDay(calendar: SchoolCalendar, date: LocalDate): boolean {
  const weekday = new Date(`${assertDate(date)}T12:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  if (calendar.closures.includes(date)) return false;
  return calendar.terms.some((t) => t.start <= date && date <= t.end);
}

/** The first school day on or after `from`, or null when no term covers any date ahead (CALENDAR_MISSING). */
export function nextSchoolDay(calendar: SchoolCalendar, from: LocalDate): LocalDate | null {
  const lastTermEnd = calendar.terms.reduce<LocalDate | null>((max, t) => (max === null || t.end > max ? t.end : max), null);
  if (lastTermEnd === null || from > lastTermEnd) return null;
  let date = assertDate(from);
  for (let i = 0; i <= SEARCH_LIMIT_DAYS; i++, date = addCalendarDays(date, 1)) {
    if (date > lastTermEnd) return null;
    if (isSchoolDay(calendar, date)) return date;
  }
  return null;
}

/** The n-th school day strictly after `date`, or null when the calendar runs out. */
export function addSchoolDays(calendar: SchoolCalendar, date: LocalDate, n: number): LocalDate | null {
  let current: LocalDate | null = date;
  for (let i = 0; i < n && current !== null; i++) current = nextSchoolDay(calendar, addCalendarDays(current, 1));
  return current;
}

/** The item's state at `now` (server clock), computed on read. */
export function itemState(item: Readonly<{ minDueDate: LocalDate; completedAt: string | null; excusedAt: string | null }>, calendar: SchoolCalendar, now: Date): ItemState {
  if (item.excusedAt) return "EXCUSED";
  if (item.completedAt) return "DONE";
  const dueOn = nextSchoolDay(calendar, item.minDueDate);
  if (dueOn === null) return "CALENDAR_MISSING";
  const today = localDate(now, calendar.timezone);
  if (today < dueOn) return "SCHEDULED";
  const lastGraceDay = addSchoolDays(calendar, dueOn, MISSED_GRACE_SCHOOL_DAYS);
  // When the calendar ends inside the grace period the item stays DUE rather than being marked missed early.
  if (lastGraceDay !== null && today > lastGraceDay) return "MISSED";
  return "DUE";
}

/** Retention credit only while the item is DUE: never before its due day, never after it is missed, excused or done. */
export const canEarnRetention = (state: ItemState): boolean => state === "DUE";

// ─── Founder decision 2026-11-13 (via CoS) + CoS rulings Q1/Q2 ──────────────────────────────────────────────────────
// ON_TIME / LATE / MISSED are explicit. Open items are evaluated against the CURRENT calendar (a closure added later
// still helps a learner who has not finished). At completion the due day, the last grace day and the timeliness are
// FROZEN (stored and protected by a DB trigger), so a closure added afterwards never flips LATE <-> ON_TIME. Only DUE or
// MISSED items may be completed. A LATE completion keeps its evidence and still shows it was MISSED first, but earns no
// retention probe (no make-up credit). MISSED is not a failure or a zero: it is "no retention evidence yet".

export type Timeliness = "ON_TIME" | "LATE";
export type StoredItem = Readonly<{
  minDueDate: LocalDate; completedAt: string | null; excusedAt: string | null;
  dueOnAtCompletion: LocalDate | null; lastGraceDayAtCompletion: LocalDate | null; timeliness: Timeliness | null;
}>;
export type CompletionFacts = Readonly<{ dueOnAtCompletion: LocalDate; lastGraceDayAtCompletion: LocalDate; timeliness: Timeliness }>;
export type ItemView = StoredItem & Readonly<{
  state: ItemState; dueOn: LocalDate | null; lastGraceDay: LocalDate | null; missedSince: LocalDate | null;
  completedOn: LocalDate | null; retentionEvidence: "NONE_YET" | null;
}>;

/** The due day and the last grace day under a calendar (null when the calendar cannot place them). */
function window(calendar: SchoolCalendar, minDue: LocalDate): { dueOn: LocalDate | null; lastGraceDay: LocalDate | null } {
  const dueOn = nextSchoolDay(calendar, minDue);
  return { dueOn, lastGraceDay: dueOn === null ? null : addSchoolDays(calendar, dueOn, MISSED_GRACE_SCHOOL_DAYS) };
}

/**
 * Facts to freeze in the completion transaction, or null when the item cannot be completed now (only DUE or MISSED
 * items can). Evaluated against the current calendar at the completion instant.
 */
export function completionFacts(item: StoredItem, calendar: SchoolCalendar, completedAt: Date): CompletionFacts | null {
  const state = itemState(item, calendar, completedAt);
  if (state !== "DUE" && state !== "MISSED") return null;
  const { dueOn, lastGraceDay } = window(calendar, item.minDueDate);
  if (dueOn === null) return null;
  // When the calendar ends inside the grace period, the grace window is open-ended (the item stays DUE): treat the
  // last school day searched as the last grace day so the frozen record is complete and the completion is ON_TIME.
  const grace = lastGraceDay ?? localDate(completedAt, calendar.timezone);
  return { dueOnAtCompletion: dueOn, lastGraceDayAtCompletion: grace, timeliness: state === "DUE" ? "ON_TIME" : "LATE" };
}

/** Q1: only an ON_TIME completion earns the retention probe; LATE records evidence without make-up credit. */
export const earnsRetentionProbe = (timeliness: Timeliness | null): boolean => timeliness === "ON_TIME";

/** The read-side view: stored facts are returned unchanged; everything else is derived. */
export function itemView(item: StoredItem, calendar: SchoolCalendar, now: Date): ItemView {
  const state = itemState(item, calendar, now);
  if (state === "DONE" && item.timeliness && item.dueOnAtCompletion && item.lastGraceDayAtCompletion) {
    return { ...item, state, dueOn: item.dueOnAtCompletion, lastGraceDay: item.lastGraceDayAtCompletion,
      missedSince: item.timeliness === "LATE" ? addCalendarDays(item.lastGraceDayAtCompletion, 1) : null,
      completedOn: localDate(new Date(item.completedAt as string), calendar.timezone), retentionEvidence: null };
  }
  const { dueOn, lastGraceDay } = state === "EXCUSED" ? { dueOn: null, lastGraceDay: null } : window(calendar, item.minDueDate);
  return { ...item, state, dueOn, lastGraceDay,
    missedSince: state === "MISSED" && lastGraceDay ? addCalendarDays(lastGraceDay, 1) : null,
    completedOn: item.completedAt ? localDate(new Date(item.completedAt), calendar.timezone) : null,
    retentionEvidence: state === "MISSED" ? "NONE_YET" : null };
}
