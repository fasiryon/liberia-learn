/**
 * Homework.questions and HomeworkSubmission.answers are JSON, and older rows use several shapes. Every page reads them
 * here. A question or answer that cannot be read keeps its place, so an answer never moves to another question.
 */
const words = (value: unknown, keys: readonly string[]): string => {
  if (typeof value === "string") return value.trim() ? value : "";
  if (!value || typeof value !== "object") return "";
  for (const key of keys) { const text = (value as Record<string, unknown>)[key]; if (typeof text === "string" && text.trim()) return text; }
  return "";
};

/** The text of every question, in the stored order. */
export function questionTexts(questions: unknown): string[] {
  return Array.isArray(questions) ? questions.map((question, index) => words(question, ["prompt", "question", "text"]) || `Question ${index + 1}`) : [];
}

/** One answer for each question, in the same order. An answer that was not given is "". */
export function answerTexts(answers: unknown, questionCount: number): string[] {
  return Array.from({ length: questionCount }, (_, index) => Array.isArray(answers) ? words(answers[index], ["answer", "text"]) : "");
}

/** False when a submission exists but its answers cannot be shown: sending again would replace them unseen. */
export function canShowEarlierAnswers(loaded: { submission?: { answers?: unknown } | null }): boolean {
  if (loaded.submission === null) return true;
  return loaded.submission !== undefined && (loaded.submission.answers === null || Array.isArray(loaded.submission.answers));
}
