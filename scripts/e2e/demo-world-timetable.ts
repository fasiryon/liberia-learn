/**
 * A/B timetables for the two-school demo world (owner rulings 2026-11-18 C1/C2 and 2026-12-15). Configuration only:
 * delivery decisions stay in lib/curriculum/v4/rotation.ts (D-7 stack, patch-id equal to feat/d7-ab-on-main).
 *
 * GRADE 4 (C2, unchanged; never silently altered): weekday-fixed weekly pattern A-B-A-B-A (A = Mon/Wed/Fri,
 *   B = Tue/Thu), 4 x 90-min blocks. A: Mathematics, English, Science, STEM & Career Discovery.
 *   B Tuesday: Social Studies, Computing, Engineering, Mathematics. B Thursday: Social Studies, Computing, Engineering, English.
 * GRADE 9 (C1 R1 + owner 12-15): CONTINUOUS alternation (Week 1 A-B-A-B-A, Week 2 B-A-B-A-B, never reset on Monday).
 *   A: Mathematics, Science, English, Social Studies. B: Civics, Computing, Engineering, AgriTech Pathway. Not represented
 *   as nationally aligned until T2 reconciles official coverage.
 *
 * CLOSURE RULE (explicit, for T2 and Atlas):
 *   G9: a closure, holiday or interrupted (cancelled) day is a NON-INSTRUCTIONAL date. It does NOT advance the rotation:
 *       the next instructional day takes the day type the closed day would have had. Instructional days therefore strictly
 *       alternate A, B, A, B across any closures, so over any term |A days - B days| <= 1 and neither subject set is
 *       systematically disadvantaged (tested). Engine: resolveRotationDay skips nonInstructionalDates without advancing.
 *   G4: day type is fixed by weekday (the approved C2 Tue/Thu block-4 allocation depends on it), so G4 closures are NOT
 *       entered as rotation non-instructional dates (that would shift Tue/Thu). A closed day simply has no lessons; the
 *       lost subjects are those of that weekday. This is the approved distribution's consequence, flagged for T2.
 *
 * Subject enum gaps (flagged for T2, no schema change here): Social Studies and Civics both map to CIVICS; STEM & Career
 *   Discovery and AgriTech Pathway map to CAREER. The display label below keeps them distinct.
 */
import type { Subject, Weekday } from "@prisma/client";
import { resolveRotationDay, type Rotation } from "../../lib/curriculum/v4/rotation";

/** A scheduled course: the Timetable enum subject, its display label, and the CURRICULUM subject code that admitted
 * packages declare (the only link from a period to content; see lib/curriculum/v4/admittedCatalog.ts). */
export type Course = { subject: Subject; label: string; curriculumSubject: string };
const C = (subject: Subject, label: string, curriculumSubject: string): Course => ({ subject, label, curriculumSubject });
export const BLOCK_TIMES = [["08:00", "09:30"], ["09:45", "11:15"], ["11:45", "13:15"], ["13:30", "15:00"]] as const;
export const WEEKDAYS: readonly Weekday[] = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"];

const G4_A = [C("MATH", "Mathematics", "MATH"), C("ENGLISH", "English", "ENGLISH"), C("SCIENCE", "Science", "SCIENCE"), C("CAREER", "STEM & Career Discovery", "STEM_CAREER_DISCOVERY")];
const G4_B_BASE = [C("CIVICS", "Social Studies", "SOCIAL_STUDIES"), C("COMPUTER_SCIENCE", "Computing", "COMPUTER_SCIENCE"), C("ENGINEERING", "Engineering", "ENGINEERING_FOUNDATIONS")];
export const G4_TEMPLATE = {
  A: G4_A,
  B: { TUESDAY: [...G4_B_BASE, C("MATH", "Mathematics", "MATH")], THURSDAY: [...G4_B_BASE, C("ENGLISH", "English", "ENGLISH")] },
  weekdayDay: { MONDAY: "A", TUESDAY: "B", WEDNESDAY: "A", THURSDAY: "B", FRIDAY: "A" } as Record<string, "A" | "B">,
  pattern: ["A", "B", "A", "B", "A", "A", "B", "A", "B", "A"] as const, // weekly A-B-A-B-A, both weeks
};
export const G9_TEMPLATE = {
  A: [C("MATH", "Mathematics", "MATH"), C("SCIENCE", "Science", "SCIENCE"), C("ENGLISH", "English", "ENGLISH"), C("CIVICS", "Social Studies", "SOCIAL_STUDIES")],
  B: [C("CIVICS", "Civics", "CIVICS"), C("COMPUTER_SCIENCE", "Computing", "COMPUTER_SCIENCE"), C("ENGINEERING", "Engineering", "ENGINEERING_FOUNDATIONS"), C("CAREER", "AgriTech Pathway", "AGRITECH_PATHWAY")],
  pattern: ["A", "B", "A", "B", "A", "B", "A", "B", "A", "B"] as const, // continuous: W1 A-B-A-B-A, W2 B-A-B-A-B
};

export type TimetableRow = { id: string; classId: string; grade: 4 | 9; dayOfWeek: Weekday; periodLabel: string; subject: Subject; label: string;
  curriculumSubject: string; startTime: string; endTime: string };

/** Every weekly row for one class. G4: only the weekday's fixed day type. G9: both A and B rows every weekday (continuous). */
export function timetableRows(classId: string, grade: 4 | 9): TimetableRow[] {
  const rows: TimetableRow[] = [];
  for (const dayOfWeek of WEEKDAYS) {
    const days: Array<["A" | "B", readonly Course[]]> = grade === 4
      ? [[G4_TEMPLATE.weekdayDay[dayOfWeek], G4_TEMPLATE.weekdayDay[dayOfWeek] === "A" ? G4_TEMPLATE.A : G4_TEMPLATE.B[dayOfWeek as "TUESDAY" | "THURSDAY"]]]
      : [["A", G9_TEMPLATE.A], ["B", G9_TEMPLATE.B]];
    for (const [day, courses] of days) courses.forEach((course, i) => rows.push({
      id: `${classId}:${dayOfWeek}:${day}-B${i + 1}`, classId, grade, dayOfWeek, periodLabel: `${day}-B${i + 1}`,
      subject: course.subject, label: course.label, curriculumSubject: course.curriculumSubject, startTime: BLOCK_TIMES[i][0], endTime: BLOCK_TIMES[i][1] }));
  }
  return rows;
}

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
