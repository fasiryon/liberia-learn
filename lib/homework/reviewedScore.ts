type Marked = { aiReviewed: boolean; aiScore: number | null };

/** The homework score a family may see: the teacher's own, or an AI score a teacher has reviewed. */
export function reviewedHomeworkScore(row: Marked & { teacherScore: number | null }): number | null {
  return row.teacherScore ?? (row.aiReviewed ? row.aiScore : null);
}

/** A stored submission as its pupil may see it: AI marks stay out until a teacher has reviewed them. */
export function submissionForPupil<T extends Marked & { aiFeedback: unknown }>(row: T): T {
  return row.aiReviewed ? row : { ...row, aiScore: null, aiFeedback: null };
}
