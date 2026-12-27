import { addSchoolDays, isSchoolDay, type LocalDate, type SchoolCalendar } from "@/lib/retention/schedulePolicy";
import type { DayBlock, SchoolDay } from "./schoolDay";

/**
 * D-RET option A (T1 12-13, CoS GO): where a lesson's NEXT_SCHOOL_DAY follow-up window and its optional enrichment are
 * delivered on the EXISTING school day (CoS resolved day or pilot A/B timetable; both are SchoolDay). Pure: no I/O, no
 * record writes, no mastery. The follow-up is delivered as the window's Assessment V2 form (gamAssessmentAdapter with the
 * window name); placement only decides the day and the block.
 *
 * Rules (order AR1 window FOLLOW_UP_15: "next school day, before new teaching"):
 *  - the day is the next SCHOOL day on the calendar (not the next calendar day); a mismatched day is refused;
 *  - the block is the next day's first period of the SAME course, at its start (before new teaching); with no such period,
 *    the first SUPPORT block long enough; otherwise refused (never silently dropped);
 *  - the window's minutes must fit the block;
 *    (a SUPPORT block qualifies only when the day has no period of that course, so it is still before new teaching);
 *  - enrichment is offered (optional) in the lesson day's first SUPPORT or END_OF_DAY block after the lesson;
 *  - overflow (order accommodation: "not finished in 15 minutes ... reassigned to the next available session without
 *    penalty; overflow is recorded"): carryForward moves only the unfinished deliveries to the next school day by the same
 *    rules, records the overflow, and keeps each delivery's attempt key, so the learner resumes the SAME Assessment V2
 *    attempt (no second attempt, no lateness field, no score change).
 */
export const FOLLOW_UP_PLACEMENT = "school-day-follow-up/1.0.0" as const;
export type FollowUpDelivery = Readonly<{ resourceId: string; window: string; minutes: number; taskIds: readonly string[] }>;
export type FollowUpOverflow = Readonly<{ fromDate: LocalDate; toDate: LocalDate; resourceIds: readonly string[] }>;
export type FollowUpPlacement = Readonly<{
  contract: typeof FOLLOW_UP_PLACEMENT; lessonDate: LocalDate; dueDate: LocalDate; course: string; planId: string; blockId: string; slot: string;
  position: "BEFORE_NEW_TEACHING" | "SUPPORT_BLOCK"; minutes: number; deliveries: readonly FollowUpDelivery[];
  /** resourceId -> the Assessment V2 clientAttemptKey; fixed by the LESSON date, so a carried delivery resumes its attempt. */
  attemptKeys: Readonly<Record<string, string>>;
  overflow: readonly FollowUpOverflow[];
  /** false for homework: collection and carry stay in the course's own period, never a SUPPORT block. */
  supportAllowed: boolean;
}>;

/** Stable per (lesson date, window, resource): never derived from the delivery date. */
export const followUpAttemptKey = (lessonDate: LocalDate, d: Pick<FollowUpDelivery, "window" | "resourceId">) =>
  `follow-up:${lessonDate}:${d.window}:${d.resourceId}`;

const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const length = (b: DayBlock) => mins(b.end) - mins(b.start);

export function placeFollowUp(input: { lessonBlock: DayBlock; lessonDate: LocalDate; calendar: SchoolCalendar; nextDay: SchoolDay; nextDate: LocalDate;
  deliveries: readonly FollowUpDelivery[] }): FollowUpPlacement | null {
  if (!input.deliveries.length) return null;
  if (input.lessonBlock.kind !== "PERIOD" || !input.lessonBlock.course) throw Error("follow_up_lesson_block_invalid");
  const keys = Object.fromEntries(input.deliveries.map((d) => [d.resourceId, followUpAttemptKey(input.lessonDate, d)]));
  return placeOn({ course: input.lessonBlock.course, lessonDate: input.lessonDate, after: input.lessonDate, calendar: input.calendar,
    nextDay: input.nextDay, nextDate: input.nextDate, deliveries: input.deliveries, attemptKeys: keys, overflow: [], supportAllowed: true });
}

function placeOn(input: { course: string; lessonDate: LocalDate; after: LocalDate; calendar: SchoolCalendar; nextDay: SchoolDay; nextDate: LocalDate;
  deliveries: readonly FollowUpDelivery[]; attemptKeys: Readonly<Record<string, string>>; overflow: readonly FollowUpOverflow[]; supportAllowed: boolean }): FollowUpPlacement {
  const dueDate = addSchoolDays(input.calendar, input.after, 1);
  if (dueDate === null) throw Error("follow_up_calendar_missing");
  if (input.nextDate !== dueDate) throw Error(`follow_up_day_mismatch:${input.nextDate}!=${dueDate}`);
  // A window's minutes are shared by every form delivered in it (FOLLOW_UP_15 holds two tasks in 15 minutes): count each window once.
  const minutes = [...new Map(input.deliveries.map((d) => [d.window, d.minutes])).values()].reduce((n, m) => n + m, 0);
  const sameCourse = input.nextDay.blocks.find((b) => b.kind === "PERIOD" && b.course === input.course);
  // SUPPORT only when the day has no period of this course: then nothing new is taught in it that day.
  // Homework is collected only in its own course's period (Atlas A4): never moved to a SUPPORT block.
  if (!input.supportAllowed && (!sameCourse || input.course !== "MATH")) throw Error("homework_no_course_period");
  const support = sameCourse ? undefined : input.nextDay.blocks.find((b) => b.kind === "SUPPORT" && length(b) >= minutes);
  const block = sameCourse ?? support;
  if (!block) throw Error("follow_up_no_block");
  if (length(block) < minutes) throw Error(`follow_up_does_not_fit:${minutes}>${length(block)}`);
  return Object.freeze({ contract: FOLLOW_UP_PLACEMENT, lessonDate: input.lessonDate, dueDate, course: input.course, planId: input.nextDay.planId, blockId: block.id,
    slot: block.slot, position: block === sameCourse ? "BEFORE_NEW_TEACHING" : "SUPPORT_BLOCK", minutes, deliveries: Object.freeze([...input.deliveries]),
    attemptKeys: Object.freeze({ ...input.attemptKeys }), overflow: Object.freeze([...input.overflow]), supportAllowed: input.supportAllowed });
}

/** Overflow: the unfinished deliveries of `previous` move to the next available session (next school day, same rules). */
export function carryForward(previous: FollowUpPlacement, input: { unfinished: readonly string[]; calendar: SchoolCalendar; nextDay: SchoolDay; nextDate: LocalDate }) {
  const deliveries = previous.deliveries.filter((d) => input.unfinished.includes(d.resourceId));
  if (deliveries.length !== new Set(input.unfinished).size) throw Error("follow_up_carry_unknown_resource");
  if (!deliveries.length) return null;
  const attemptKeys = Object.fromEntries(deliveries.map((d) => [d.resourceId, previous.attemptKeys[d.resourceId]]));
  return placeOn({ course: previous.course, lessonDate: previous.lessonDate, after: previous.dueDate, calendar: input.calendar, nextDay: input.nextDay,
    nextDate: input.nextDate, deliveries, attemptKeys, supportAllowed: previous.supportAllowed,
    overflow: [...previous.overflow, { fromDate: previous.dueDate, toDate: input.nextDate, resourceIds: deliveries.map((d) => d.resourceId) }] });
}

export function placeEnrichment(input: { lessonDay: SchoolDay; lessonBlock: DayBlock; taskIds: readonly string[] }) {
  if (!input.taskIds.length) return null;
  const after = input.lessonDay.blocks.slice(input.lessonDay.blocks.findIndex((b) => b.id === input.lessonBlock.id) + 1);
  const block = after.find((b) => b.kind === "SUPPORT" || b.kind === "END_OF_DAY");
  if (!block) throw Error("enrichment_no_block");
  return Object.freeze({ planId: input.lessonDay.planId, blockId: block.id, slot: block.slot, optional: true as const, counted: false as const, taskIds: Object.freeze([...input.taskIds]) });
}

/**
 * Homework (T2 academic ruling 12-13): ASSIGNED at the close of the lesson (the lesson block's end, on the lesson's school day)
 * for independent practice, COLLECTED the next school day before new teaching by the same placement rules, as its own keyed
 * Assessment V2 form. The collection allowance is the HOMEWORK window's own minutes (null when the order states none); it is
 * never added to a follow-up window's budget. Attempt keys are fixed by the lesson date, so carryForward on the collection
 * keeps the same attempt. Homework is never the seven-day retrieval (that stays on the D-RET scheduler).
 */
export const HOMEWORK_PLACEMENT = "school-day-homework/1.0.0" as const;
export type HomeworkDelivery = Readonly<{ resourceId: string; window: string; minutes: number | null; taskIds: readonly string[] }>;
export const homeworkAttemptKey = (lessonDate: LocalDate, d: Pick<HomeworkDelivery, "window" | "resourceId">) =>
  `homework:${lessonDate}:${d.window}:${d.resourceId}`;

export function placeHomework(input: { lessonDay: SchoolDay; lessonBlock: DayBlock; lessonDate: LocalDate; calendar: SchoolCalendar;
  nextDay: SchoolDay; nextDate: LocalDate; deliveries: readonly HomeworkDelivery[] }) {
  if (!input.deliveries.length) return null;
  const block = input.lessonDay.blocks.find((b) => b.id === input.lessonBlock.id);
  if (!block || block.kind !== "PERIOD" || !block.course) throw Error("homework_lesson_block_invalid");
  if (!isSchoolDay(input.calendar, input.lessonDate)) throw Error("homework_assignment_not_school_day");
  const stated = input.deliveries.map((d) => d.minutes).filter((m): m is number => m !== null);
  const collection = placeOn({ course: block.course, lessonDate: input.lessonDate, after: input.lessonDate, calendar: input.calendar,
    nextDay: input.nextDay, nextDate: input.nextDate, deliveries: input.deliveries.map((d) => ({ ...d, minutes: d.minutes ?? 0 })),
    attemptKeys: Object.fromEntries(input.deliveries.map((d) => [d.resourceId, homeworkAttemptKey(input.lessonDate, d)])), overflow: [], supportAllowed: false });
  return Object.freeze({
    contract: HOMEWORK_PLACEMENT,
    assignment: Object.freeze({ date: input.lessonDate, planId: input.lessonDay.planId, blockId: block.id, slot: block.slot, at: "LESSON_CLOSE" as const, availableFrom: block.end }),
    collection,
    /** The window's own collection allowance; null = the order states none (never borrowed from a follow-up window). */
    collectionMinutes: stated.length ? [...new Map(input.deliveries.filter((d) => d.minutes !== null).map((d) => [d.window, d.minutes!])).values()].reduce((n, m) => n + m, 0) : null,
  });
}
