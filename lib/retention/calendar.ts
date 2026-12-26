/**
 * D-RET: the school calendar the retention policy evaluates against (spec §1 "School day"). Reads the school's
 * timezone, the terms of its ACTIVE academic year and its closures, scoped strictly by schoolId. With no active year
 * (or no terms) the term list is empty and the policy reports CALENDAR_MISSING: it fails closed, never silently due.
 * Term start/end are date-only values stored at UTC midnight, so their UTC calendar date is the local school date.
 */
import type { PrismaClient } from "@prisma/client";
import type { LocalDate, SchoolCalendar } from "./schedulePolicy";

type CalendarDb = Pick<PrismaClient, "school" | "academicYear" | "schoolClosure">;
const utcDate = (value: Date): LocalDate => value.toISOString().slice(0, 10);

export async function loadSchoolCalendar(db: CalendarDb, schoolId: string): Promise<SchoolCalendar | null> {
  const school = await db.school.findUnique({ where: { id: schoolId }, select: { timezone: true } });
  if (!school) return null;
  const [year, closures] = await Promise.all([
    db.academicYear.findFirst({ where: { schoolId, isActive: true }, select: { terms: { select: { startDate: true, endDate: true } } } }),
    db.schoolClosure.findMany({ where: { schoolId }, select: { date: true } }),
  ]);
  const terms = (year?.terms ?? []).map((t) => ({ start: utcDate(t.startDate), end: utcDate(t.endDate) }))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return { timezone: school.timezone, terms, closures: closures.map((c) => c.date).sort() };
}
