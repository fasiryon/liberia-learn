/** Which demo lessons the nightly job carries into the current week. Pure: it decides, the job writes. */
export type DemoWork = {
  id: string; classId: string; contentId: string; scheduledDate: Date; createdAt: Date;
  periodNumber: number | null; startTime: string | null; status: string | null;
};
const DAY_MS = 86_400_000;

/**
 * One lesson per class, weekday and period: the newest one dated up to the end of this week.
 * Older lessons stay on the dates they had, and a lesson planned for a later week is not
 * pulled back. Lessons that are not confirmed never take a confirmed lesson's place.
 */
export function demoWeekMoves(rows: DemoWork[], now: Date, pinnedId: string): Array<{ id: string; scheduledDate: Date }> {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const monday = today - ((now.getUTCDay() + 6) % 7) * DAY_MS;
  const newest = new Map<string, { row: DemoWork; target: number }>();
  for (const row of rows) {
    if (row.id === pinnedId || row.status === "dismissed" || row.scheduledDate.getTime() >= monday + 7 * DAY_MS) continue;
    const day = row.scheduledDate.getUTCDay();
    const target = monday + (day === 0 || day === 6 ? 0 : day - 1) * DAY_MS;
    const slot = row.periodNumber != null ? `period ${row.periodNumber}` : row.startTime ? `time ${row.startTime}` : `lesson ${row.contentId}`;
    const key = JSON.stringify([row.classId, target, slot, row.status === "suggested"]);
    const held = newest.get(key)?.row;
    const newer = !held || row.scheduledDate.getTime() - held.scheduledDate.getTime() || row.createdAt.getTime() - held.createdAt.getTime() || (row.id > held.id ? 1 : -1);
    if (newer === true || (typeof newer === "number" && newer > 0)) newest.set(key, { row, target });
  }
  return [...newest.values()].filter(({ row, target }) => row.scheduledDate.getTime() !== target)
    .map(({ row, target }) => ({ id: row.id, scheduledDate: new Date(target) }));
}
