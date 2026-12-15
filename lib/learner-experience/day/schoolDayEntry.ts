/**
 * Whether the signed-in student gets the School Day entry on /student/today (owner 2026-12-15). It asks exactly the
 * admission /learn/day itself uses (resolvePilotDay: preview flag, active school, own enrolment, the school's single
 * governed preview policy, canonicalRecordWrites false), so the link can never appear for someone the route refuses.
 * It grants nothing: /learn/day re-checks on every request. No student ids here; any failure means no entry.
 */
import { resolvePilotDay } from "@/lib/curriculum/v4/pilotDay";

export const SCHOOL_DAY_HREF = "/learn/day";
type Db = Parameters<typeof resolvePilotDay>[0];
type User = Parameters<typeof resolvePilotDay>[1];

export async function schoolDayEntryHref(db: Db, user: User, now = new Date()): Promise<string | null> {
  try {
    const pilot = await resolvePilotDay(db, user, now);
    return pilot && pilot.canonicalRecordWrites === false ? SCHOOL_DAY_HREF : null;
  } catch {
    return null;
  }
}
