export type SchoolClass = { id: string; name: string; subject: string; teacher: string | null; pupils: number; lessonsThisMonth: number; average: number | null; attendance30: number | null; markedToday: number | null };

/** What is really missing for a class today, or null. It never says a class is doing well. */
export const classNeeds = (row: SchoolClass, schoolDay: boolean) => !row.teacher ? "No teacher yet" : schoolDay && row.pupils > 0 && row.markedToday === 0 ? "Attendance not taken" : null;
