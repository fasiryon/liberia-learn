/**
 * The final questions of an assigned lesson. One rule for what the pupil sees and what the server scores.
 * `index` is the question's place in the stored list, so leaving out a broken question never moves the others.
 */
export type ExitQuestion = Readonly<{ index: number; question: string; type: "mcq" | "short_answer"; choices?: readonly string[]; standardCode?: string }>;
export type ExitAnswer = Readonly<{ questionIndex: number; answer: string | number | null }>;

/** A question without words, or a choice question without at least two choices, cannot be answered: it is never shown and never scored. */
export function usableExitQuestions(value: unknown): ExitQuestion[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index): ExitQuestion[] => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const source = item as Record<string, unknown>;
    // Some lessons keep the words under "prompt".
    const question = [source.question, source.prompt].map((words) => typeof words === "string" ? words.trim() : "").find(Boolean) ?? "";
    const choices = Array.isArray(source.choices) ? source.choices : [];
    const type = source.type === "mcq" || (source.type !== "short_answer" && choices.length > 0) ? "mcq" : "short_answer";
    if (!question || (type === "mcq" && (choices.length < 2 || choices.some((choice) => typeof choice !== "string" || !choice.trim())))) return [];
    return [{ index, question, type, ...(type === "mcq" ? { choices: choices as string[] } : {}), ...(typeof source.standardCode === "string" ? { standardCode: source.standardCode } : {}) }];
  });
}

/** Where a lesson keeps its final questions: its own column first, then the lesson text. */
export function storedExitQuestions(content: { deliveryProfile?: unknown; payload?: unknown }): unknown[] {
  const payload = content.payload as { deliveryProfile?: unknown } | null | undefined;
  const profile = (content.deliveryProfile ?? payload?.deliveryProfile) as { exitTicket?: { questions?: unknown } } | null | undefined;
  return Array.isArray(profile?.exitTicket?.questions) ? profile.exitTicket.questions : [];
}

export const isAnswered = (answer: unknown): boolean => (typeof answer === "number" && Number.isFinite(answer)) || (typeof answer === "string" && answer.trim() !== "");

/** null when nothing has a known answer. A question left out counts as wrong: one right answer of five is 20, not 100. */
export function scoreExitTicket(stored: unknown, answers: readonly ExitAnswer[]): number | null {
  if (!Array.isArray(stored)) return null;
  let scoreable = 0, correct = 0;
  for (const { index } of usableExitQuestions(stored)) {
    const source = stored[index] as Record<string, unknown>;
    const key = source.correctAnswer ?? source.answer ?? source.correctOption ?? null;
    if (key === null) continue;
    scoreable += 1;
    const given = answers.find((answer) => answer.questionIndex === index)?.answer;
    if (isAnswered(given) && String(key) === String(given)) correct += 1;
  }
  return scoreable ? Math.round((correct / scoreable) * 100) : null;
}

/** Final: sending the same empty hand-in again can never succeed. */
export const LESSON_ANSWERS_MISSING = "lesson_answers_missing";

/** A lesson that has questions is not finished by handing in nothing. */
export function handedInNothing(stored: unknown, answers: readonly ExitAnswer[]): boolean {
  const questions = usableExitQuestions(stored);
  return questions.length > 0 && !questions.some(({ index }) => answers.some((answer) => answer.questionIndex === index && isAnswered(answer.answer)));
}
