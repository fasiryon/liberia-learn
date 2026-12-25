/**
 * What an assignment mark means, in one place. `score` is out of Assignment.points. `aiGrade` is the software's
 * suggestion and is a percent (lib/ai/homeworkGrader.ts), so it becomes a mark only when a teacher approves it.
 */

/** A share of the points as a whole mark, halves up: 17 of 20 questions on work worth 10 is 9. */
export const markFromShare = (part: number, whole: number, points: number) => Math.round((part * points) / whole);

/** Why this cannot be the mark, or null when it can. It is never cut down to fit. */
export function markProblem(mark: number, points: number): string | null {
  return Number.isInteger(mark) && mark >= 0 && mark <= points ? null : `This work is worth ${points}. Give a whole mark from 0 to ${points}.`;
}

/** What was typed in a mark box. An empty box is no mark, never 0. */
export const typedMark = (value: string) => (value.trim() === "" ? Number.NaN : Number(value));

/** For screens and messages. An older mark above the points is shown as stored, with a request to check it. */
export const markOutOf = (mark: number, points: number) => `${mark}/${points}${mark > points ? " (check this mark)" : ""}`;

/** For averages. Null when there is no mark, or when it cannot be right (above the points), so it is left out. */
export function markPercent(mark: number | null | undefined, points: number | null | undefined): number | null {
  return typeof mark === "number" && typeof points === "number" && points > 0 && mark >= 0 && mark <= points ? (mark / points) * 100 : null;
}

/** The average of those percents, not rounded. Null when nothing can be counted. */
export function averagePercent(rows: { score: number | null; points: number | null | undefined }[]): number | null {
  const percents = rows.flatMap((row) => markPercent(row.score, row.points) ?? []);
  return percents.length > 0 ? percents.reduce((sum, percent) => sum + percent, 0) / percents.length : null;
}

/** Older rows have 50 where the grader was blocked or failed. These sentences came with it. */
const NOT_A_SUGGESTION = [
  "AI grading was blocked by the safety moderation check and needs manual review.",
  "AI grading encountered an issue — teacher review required.",
];
type Suggested = { aiGrade: number | null; aiRationale?: string | null };

/** The software's suggestion as a percent, or null when it made none. */
export const suggestedPercent = (row: Suggested) => (row.aiGrade === null || NOT_A_SUGGESTION.includes(row.aiRationale ?? "") ? null : row.aiGrade);

/** The mark a teacher may approve as it stands. Null asks for a typed mark: an old 50 may be a placeholder nobody can tell apart. */
export function approvableMark(row: Suggested, points: number): number | null {
  const percent = suggestedPercent(row);
  return percent === null || percent === 50 ? null : markFromShare(percent, 100, points);
}
