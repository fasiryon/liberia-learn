/**
 * Honest content-gap label for a timetable period (owner 12-15: no stretching or duplication of 45-minute lessons
 * into 90-minute blocks). A period of 90+ minutes with no lesson or assignment attached says so explicitly; it never
 * offers a 45-minute lesson in its place. Derived from the period's real times, not from any school identity.
 */
const minutes = (t: string | null | undefined) => (t && /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null);
export const BLOCK_CONTENT_GAP_NOTE = "No approved 90-minute lesson yet - teacher-led block";

export function blockContentNote(startTime: string | null | undefined, endTime: string | null | undefined, hasContent: boolean): string | null {
  const start = minutes(startTime), end = minutes(endTime);
  if (hasContent || start === null || end === null || end - start < 90) return null;
  return BLOCK_CONTENT_GAP_NOTE;
}
