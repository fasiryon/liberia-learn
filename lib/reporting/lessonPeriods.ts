/**
 * One lesson per class, day and period, for counting. Copies left in the same period are one lesson, not many.
 * A row with no period and no time of its own is counted once per lesson. The newest copy stands for the period.
 */
export type LessonRow = {
  id: string; classId: string; contentId: string | null; scheduledDate: Date;
  periodNumber?: number | null; startTime?: string | null; status?: string | null; createdAt?: Date | null;
};
export type LessonPeriod<T extends LessonRow> = { classId: string; lesson: T; ids: string[] };

export function lessonPeriods<T extends LessonRow>(rows: T[]): LessonPeriod<T>[] {
  const periods = new Map<string, LessonPeriod<T>>();
  for (const row of rows) {
    if (row.status === "dismissed" || row.status === "suggested") continue;
    const place = row.periodNumber != null ? ["period", row.periodNumber] : row.startTime ? ["time", row.startTime] : ["lesson", row.contentId ?? row.id];
    const key = JSON.stringify([row.classId, row.scheduledDate.toISOString().slice(0, 10), ...place]);
    const held = periods.get(key);
    if (!held) { periods.set(key, { classId: row.classId, lesson: row, ids: [row.id] }); continue; }
    held.ids.push(row.id);
    if ((row.createdAt?.getTime() ?? 0) > (held.lesson.createdAt?.getTime() ?? 0)) held.lesson = row;
  }
  return [...periods.values()];
}

/** Share of expected finishes that happened, or null when nothing was expected yet. Each pupil counts once per period. */
export function completionPercent(
  periods: Array<{ classId: string; ids: string[] }>,
  finished: Array<{ scheduledWorkId: string; studentId: string }>,
  pupilsInClass: (classId: string) => number,
): number | null {
  const pupilsByWork = new Map<string, string[]>();
  for (const row of finished) pupilsByWork.set(row.scheduledWorkId, [...(pupilsByWork.get(row.scheduledWorkId) ?? []), row.studentId]);
  let expected = 0, done = 0;
  for (const period of periods) {
    const pupils = pupilsInClass(period.classId);
    expected += pupils;
    done += Math.min(pupils, new Set(period.ids.flatMap((id) => pupilsByWork.get(id) ?? [])).size);
  }
  return expected > 0 ? Math.round((done / expected) * 100) : null;
}
