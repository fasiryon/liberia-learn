/**
 * Timetables for the two-school demo world. Configuration only: delivery decisions stay in
 * lib/curriculum/v4/rotation.ts (D-7 stack) and content selection in lib/curriculum/v4/admittedCatalog.ts.
 *
 * SCHEDULING MODEL IS SCHOOL CONFIGURATION (owner correction 2026-12-15), never per student:
 *   TRADITIONAL_45 (School A): 8 periods x 45 min, the same conventional daily schedule every weekday, no rotation.
 *     P1-P6 reuse the existing STANDARD_45 band template (docs/program/STEM_SCHOOL_DAY_PLANS_V1.md: grades 3-5 and
 *     6-9). P7 and P8 follow that plan's existing support and end-of-day slots but are 45 minutes here; the 8 x 45
 *     subject allocation is NOT reconciled. T2 reconciles it, and both slots are labelled pending (no invented subject).
 *   BLOCK_90 (School B): 4 x 90-min A/B blocks.
 *     G4 (C2, unchanged): weekday-fixed A-B-A-B-A (A = Mon/Wed/Fri, B = Tue/Thu). A: Mathematics, English, Science,
 *       STEM & Career Discovery. B Tue: Social Studies, Computing, Engineering, Mathematics. B Thu: ... English.
 *     G9 (R1 + owner 12-15): CONTINUOUS alternation (W1 A-B-A-B-A, W2 B-A-B-A-B, never reset on Monday).
 *       A: Mathematics, Science, English, Social Studies. B: Civics, Computing, Engineering, AgriTech Pathway.
 *   Not represented as nationally aligned until T2 reconciles official coverage.
 *
 * COURSE IDENTITY: every period names a distinct course (courseId). Content resolves by courseId, never by the shared
 *   Timetable Subject category: Social Studies is not Civics and STEM & Career Discovery is not AgriTech (owner 12-15).
 *   The enum category (CIVICS, CAREER, ...) is kept for reporting only.
 *
 * CLOSURE RULE (explicit, for T2 and Atlas). Calendars are per school: the school config's `closures` list (INTERIM
 *   adapter, CoS P1-E 12-16; D-RET SchoolClosure is the eventual sole source). On a closure EVERY class has no lessons.
 *   rotationFor's `closures` argument is for unit tests of rotation semantics only; the seed never copies closures in.
 *   BLOCK_90 G9: a closure is a NON-INSTRUCTIONAL date and does NOT advance the rotation; instructional days strictly
 *     alternate, so over any term |A days - B days| <= 1 (tested).
 *   BLOCK_90 G4: weekday-fixed per C2, so closures are NOT entered into the rotation (that would shift the approved
 *     Tue/Thu allocation); a closed day loses that weekday's subjects. Flagged for T2.
 *   TRADITIONAL_45: no rotation; a closed day loses that day's periods, which are identical every day.
 */
import type { Subject, Weekday } from "@prisma/client";
import { resolveRotationDay, type Rotation } from "../../lib/curriculum/v4/rotation";

export type ScheduleModel = "TRADITIONAL_45" | "BLOCK_90";
export const PERIOD_MINUTES: Record<ScheduleModel, number> = { TRADITIONAL_45: 45, BLOCK_90: 90 };
/** A scheduled course: Timetable enum category (reporting), display label, and the course identity content resolves by. */
export type Course = { subject: Subject; label: string; courseId: string; pending?: true };
const C = (subject: Subject, label: string, courseId: string): Course => ({ subject, label, courseId });
const PENDING = (label: string, courseId: string): Course => ({ subject: "ENGLISH", label: `${label} (allocation pending T2)`, courseId, pending: true });

export const WEEKDAYS: readonly Weekday[] = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"];
const BLOCK_TIMES = [["08:00", "09:30"], ["09:45", "11:15"], ["11:45", "13:15"], ["13:30", "15:00"]] as const;
/** STANDARD_45 anchors for P1-P6 (45 min + 5 min transition; break after P2, lunch after P4), then P7-P8. */
const PERIOD_TIMES = [["08:20", "09:05"], ["09:10", "09:55"], ["10:20", "11:05"], ["11:10", "11:55"], ["12:40", "13:25"],
  ["13:30", "14:15"], ["14:20", "15:05"], ["15:10", "15:55"]] as const;

const G4 = {
  math: C("MATH", "Mathematics", "stem1-g4-math"), english: C("ENGLISH", "English", "stem1-g4-english"),
  science: C("SCIENCE", "Science", "stem1-g4-science"), career: C("CAREER", "STEM & Career Discovery", "stem1-g4-stem-career-discovery"),
  social: C("CIVICS", "Social Studies", "stem1-g4-social-studies"), computing: C("COMPUTER_SCIENCE", "Computing", "stem1-g4-computing"),
  engineering: C("ENGINEERING", "Engineering", "stem1-g4-engineering"),
};
const G9 = {
  math: C("MATH", "Mathematics", "stem1-g9-math"), science: C("SCIENCE", "Science", "stem1-g9-science"),
  english: C("ENGLISH", "English", "stem1-g9-english"), social: C("CIVICS", "Social Studies", "stem1-g9-social-studies"),
  civics: C("CIVICS", "Civics", "stem1-g9-civics"), computing: C("COMPUTER_SCIENCE", "Computing", "stem1-g9-computing"),
  engineering: C("ENGINEERING", "Engineering", "stem1-g9-engineering"), agritech: C("CAREER", "AgriTech Pathway", "stem1-g9-agritech-pathway"),
};

export const G4_TEMPLATE = {
  A: [G4.math, G4.english, G4.science, G4.career],
  B: { TUESDAY: [G4.social, G4.computing, G4.engineering, G4.math], THURSDAY: [G4.social, G4.computing, G4.engineering, G4.english] },
  weekdayDay: { MONDAY: "A", TUESDAY: "B", WEDNESDAY: "A", THURSDAY: "B", FRIDAY: "A" } as Record<string, "A" | "B">,
  pattern: ["A", "B", "A", "B", "A", "A", "B", "A", "B", "A"] as const,
};
export const G9_TEMPLATE = {
  A: [G9.math, G9.science, G9.english, G9.social],
  B: [G9.civics, G9.computing, G9.engineering, G9.agritech],
  pattern: ["A", "B", "A", "B", "A", "B", "A", "B", "A", "B"] as const,
};
/** TRADITIONAL_45 daily periods: the existing STANDARD_45 band rows for P1-P6, then the two unreconciled slots. */
export const TRADITIONAL_TEMPLATE: Record<4 | 9, readonly Course[]> = {
  4: [G4.math, G4.science, G4.english, G4.social, G4.computing, G4.engineering,
    PENDING("Differentiated support", "pending-g4-p7-support"), PENDING("End-of-day activity", "pending-g4-p8-end-of-day")],
  9: [G9.math, G9.science, G9.english, G9.civics, G9.computing, G9.engineering,
    PENDING("Differentiated support", "pending-g9-p7-support"), PENDING("End-of-day activity", "pending-g9-p8-end-of-day")],
};

export type TimetableRow = { id: string; classId: string; grade: 4 | 9; model: ScheduleModel; minutes: number; dayOfWeek: Weekday;
  periodLabel: string; subject: Subject; label: string; courseId: string; pending: boolean; startTime: string; endTime: string };

/** Every weekly row for one class under its school's model. BLOCK_90 G4: the weekday's fixed day type; BLOCK_90 G9:
 * both A and B rows every weekday (continuous); TRADITIONAL_45: the same eight periods every weekday. */
export function timetableRows(classId: string, grade: 4 | 9, model: ScheduleModel): TimetableRow[] {
  const rows: TimetableRow[] = [];
  const push = (dayOfWeek: Weekday, label: string, course: Course, [startTime, endTime]: readonly [string, string]) => rows.push({
    id: `${classId}:${dayOfWeek}:${label}`, classId, grade, model, minutes: PERIOD_MINUTES[model], dayOfWeek, periodLabel: label,
    subject: course.subject, label: course.label, courseId: course.courseId, pending: course.pending === true, startTime, endTime });
  for (const dayOfWeek of WEEKDAYS) {
    if (model === "TRADITIONAL_45") { TRADITIONAL_TEMPLATE[grade].forEach((c, i) => push(dayOfWeek, `P${i + 1}`, c, PERIOD_TIMES[i])); continue; }
    const days: Array<["A" | "B", readonly Course[]]> = grade === 4
      ? [[G4_TEMPLATE.weekdayDay[dayOfWeek], G4_TEMPLATE.weekdayDay[dayOfWeek] === "A" ? G4_TEMPLATE.A : G4_TEMPLATE.B[dayOfWeek as "TUESDAY" | "THURSDAY"]]]
      : [["A", G9_TEMPLATE.A], ["B", G9_TEMPLATE.B]];
    for (const [day, courses] of days) courses.forEach((c, i) => push(dayOfWeek, `${day}-B${i + 1}`, c, BLOCK_TIMES[i]));
  }
  return rows;
}

/** BLOCK_90 rotations only; a TRADITIONAL_45 class has none (its untagged periods are all delivered every day). */
export function rotationFor(id: string, classIds: string[], grade: 4 | 9, anchorDate: string, closures: readonly string[] = []): Rotation {
  return { id, classIds, anchorDate, pattern: [...(grade === 4 ? G4_TEMPLATE.pattern : G9_TEMPLATE.pattern)],
    nonInstructionalDates: grade === 4 ? [] : [...closures] };
}

/** Instructional day-type counts between two dates (inclusive), as the server resolver decides them. */
export function rotationBalance(rotation: Rotation, from: string, to: string): { A: number; B: number } {
  const out = { A: 0, B: 0 };
  for (let ms = Date.parse(from + "T00:00:00Z"); ms <= Date.parse(to + "T00:00:00Z"); ms += 86400000) {
    const day = resolveRotationDay(rotation, new Date(ms).toISOString().slice(0, 10));
    if (day !== "NONE") out[day]++;
  }
  return out;
}
