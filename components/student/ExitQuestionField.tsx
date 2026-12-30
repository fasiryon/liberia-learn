"use client";

/** One final question of a lesson, the same in an assigned lesson and in a teacher's copy. */
export function ExitQuestionField({ question, answer, onAnswer, disabled }: {
  question: { index: number; question: string; type: string; choices?: readonly string[] };
  answer: string | undefined; onAnswer: (answer: string) => void; disabled: boolean;
}) {
  return <fieldset className="ll6-question" disabled={disabled}>
    <legend>{question.question}</legend>
    {question.type === "mcq" ? <div className="ll6-choices">{(question.choices ?? []).map((choice, choiceIndex) => (
      <label key={choiceIndex}><input type="radio" name={`exit-ticket-${question.index}`} checked={answer === String(choiceIndex)}
        onChange={() => onAnswer(String(choiceIndex))} /><span>{choice}</span></label>))}</div>
      : <textarea aria-label="Your answer" rows={6} value={answer ?? ""} placeholder="Write your answer here" onChange={(event) => onAnswer(event.target.value)} />}
  </fieldset>;
}
