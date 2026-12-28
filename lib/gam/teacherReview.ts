/**
 * GAM G-3 teacher review contract (founder-approved 2026-11-05).
 *
 * The AI homework score (`HomeworkSubmission.aiScore`, from lib/ai/homework-grader) is a PROVISIONAL suggestion only.
 * The official mark is the teacher's score, recorded through the existing POST /api/homework/grade, which is
 * class.grade.official-gated and audited in one transaction (AT-GRADE-01-HW). Nothing here writes the AI score anywhere.
 */
export const PROVISIONAL_LABEL = "PROVISIONAL: AI suggestion, not an official mark";
export const GRADE_ROUTE = "/api/homework/grade";

export type ProvisionalAiScore = { score: number; feedback: string | null; status: "PROVISIONAL" };
export type OfficialTeacherScore = { score: number; notes: string | null; status: "TEACHER_SCORED" };
export type HomeworkReviewRow = {
  submissionId: string;
  homeworkId?: string;
  homeworkTitle?: string;
  studentId?: string;
  studentName?: string | null;
  submittedAt?: string;
  /** The name of these exact answers. Sent back with the mark, so it is saved only for them. */
  seenWork?: string;
  ai: ProvisionalAiScore | null;
  official: OfficialTeacherScore | null;
  /** The official revision (latest homework.grade.official audit id; null before any official mark). */
  revision?: string | null;
};
export type GradeRequest = { url: string; body: { submissionId: string; teacherScore: number; teacherNotes: string | null; expectedTeacherScore: number | null; expectedRevision: string | null; seenWork: string | null } };

/** aiFeedback is Json: a string, or an object carrying `feedback`. Anything else is not shown. */
export function aiFeedbackText(value: unknown): string | null {
  if (typeof value === "string") return value.slice(0, 2000);
  const feedback = (value as { feedback?: unknown } | null)?.feedback;
  return typeof feedback === "string" ? feedback.slice(0, 2000) : null;
}

/** The teacher adopts the AI suggestion as their own score (rounded to a whole percent, as the grade route stores). */
export function approveAiSuggestionRequest(row: HomeworkReviewRow): GradeRequest {
  if (!row.ai || !Number.isFinite(row.ai.score)) throw new Error("No AI suggestion to approve");
  const teacherScore = Math.min(100, Math.max(0, Math.round(row.ai.score)));
  return { url: GRADE_ROUTE, body: { submissionId: row.submissionId, teacherScore, teacherNotes: row.official?.notes ?? null, expectedTeacherScore: row.official?.score ?? null, expectedRevision: row.revision ?? null, seenWork: row.seenWork ?? null } };
}

/** The teacher's own score, 0..100, with optional notes. */
export function overrideRequest(row: HomeworkReviewRow, score: string, notes: string): GradeRequest {
  const trimmed = score.trim();
  const teacherScore = /^\d{1,3}(\.\d+)?$/.test(trimmed) ? Number(trimmed) : NaN;
  if (!Number.isFinite(teacherScore) || teacherScore < 0 || teacherScore > 100) throw new Error("Score must be a number between 0 and 100.");
  const cleanNotes = notes.trim();
  return { url: GRADE_ROUTE, body: { submissionId: row.submissionId, teacherScore, teacherNotes: cleanNotes ? cleanNotes.slice(0, 2000) : null, expectedTeacherScore: row.official?.score ?? null, expectedRevision: row.revision ?? null, seenWork: row.seenWork ?? null } };
}
