/**
 * REC-11: one rule for showing a homework score on a screen (pure, client-safe).
 *
 * The teacher's score is the official mark (TEACHER_SCORED); a teacher's zero is an official zero. The AI score is a
 * PROVISIONAL suggestion only (lib/gam/teacherReview.ts). Students see it only after a teacher reviewed it
 * (aiReviewed), as the student homework API already does; before that it is withheld (AWAITING_REVIEW). Teachers see
 * it labelled PROVISIONAL. Screens must not merge the two with `teacherScore ?? aiScore`.
 */
import { PROVISIONAL_LABEL } from "./teacherReview";

export type HomeworkScoreSource = { teacherScore: number | null; aiScore: number | null; aiReviewed: boolean };
export type HomeworkScoreAudience = "student" | "teacher";
export type HomeworkScoreDisplay =
  | { status: "TEACHER_SCORED"; score: number; label: string }
  | { status: "PROVISIONAL"; score: number; label: string }
  | { status: "AWAITING_REVIEW"; score: null; label: string }
  | { status: "NOT_SCORED"; score: null; label: string };

export const STUDENT_PROVISIONAL_LABEL = "Provisional AI feedback, not an official mark";

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

export function homeworkScoreDisplay(s: HomeworkScoreSource, audience: HomeworkScoreAudience): HomeworkScoreDisplay {
  if (finite(s.teacherScore)) return { status: "TEACHER_SCORED", score: Math.round(s.teacherScore), label: "Teacher score" };
  if (finite(s.aiScore)) {
    if (audience === "teacher") return { status: "PROVISIONAL", score: Math.round(s.aiScore), label: PROVISIONAL_LABEL };
    if (s.aiReviewed) return { status: "PROVISIONAL", score: Math.round(s.aiScore), label: STUDENT_PROVISIONAL_LABEL };
    return { status: "AWAITING_REVIEW", score: null, label: "Awaiting teacher review" };
  }
  return { status: "NOT_SCORED", score: null, label: "Not graded yet" };
}
