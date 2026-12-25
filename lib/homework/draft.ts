/**
 * A half-written homework answer, kept on this device only until the server has it. The name holds the pupil and the
 * homework, so on a shared phone one pupil never sees another's words. `sent` is what the server held when the draft
 * was written: if that has changed since, the draft is older than the answers sent, and it is dropped.
 */
const name = (pupilId: string, homeworkId: string) => `ll-homework-draft:${pupilId}:${homeworkId}`;
const same = (one: unknown, two: readonly string[]) => JSON.stringify(one) === JSON.stringify(two);

export function keepDraft(pupilId: string, homeworkId: string, answers: readonly string[], sent: readonly string[]): void {
  try {
    if (same(answers, sent)) localStorage.removeItem(name(pupilId, homeworkId));
    else localStorage.setItem(name(pupilId, homeworkId), JSON.stringify({ answers, sent }));
  } catch { /* A full or blocked store must not stop the pupil from writing. */ }
}

export function clearDraft(pupilId: string, homeworkId: string): void {
  try { localStorage.removeItem(name(pupilId, homeworkId)); } catch { /* Nothing was kept. */ }
}

/** The kept answers, or null when there are none that still belong with what the server holds. */
export function readDraft(pupilId: string, homeworkId: string, sent: readonly string[]): string[] | null {
  try {
    const kept = JSON.parse(localStorage.getItem(name(pupilId, homeworkId)) ?? "null") as { answers?: unknown; sent?: unknown } | null;
    if (!kept) return null;
    const { answers } = kept;
    if (same(kept.sent, sent) && !same(answers, sent) && Array.isArray(answers) && answers.length === sent.length && answers.every((one) => typeof one === "string")) return answers;
    clearDraft(pupilId, homeworkId);
  } catch { /* It cannot be read, so there is no draft. */ }
  return null;
}
