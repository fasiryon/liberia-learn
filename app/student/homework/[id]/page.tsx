// app/student/homework/[id]/page.tsx
// NR-14A: wired to submitWithQueue — works offline, replays on reconnect.
"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import { submitWithQueue } from "@/lib/offline/submitWithQueue";
import { clearDraft, keepDraft, readDraft } from "@/lib/homework/draft";
import { answerTexts, canShowEarlierAnswers, questionTexts } from "@/lib/homework/questions";
import { reviewedHomeworkScore } from "@/lib/homework/reviewedScore";

interface Homework {
  id: string;
  title: string;
  instructions: string | null;
  questions: string[];
  /** This student has already sent answers. */
  sentBefore: boolean;
  /** False when earlier answers exist but cannot be shown. Sending is then blocked, because it would replace them. */
  canSend: boolean;
  /** A teacher has marked or checked it, so the answers stay as they are. */
  closed: boolean;
  pupilId: string | null;
  /** The answers the server holds. */
  sent: string[];
  /** What a teacher gave or checked. Null until then. */
  mark: number | null;
  words: string | null;
}

type SubmitStatus =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "submitted" }
  | { kind: "queued" }
  | { kind: "error"; message: string };

export default function StudentHomeworkTake({
  params,
}: {
  params: { id: string };
}) {
  const homeworkId = params.id;

  const [homework, setHomework] = useState<Homework | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
  const [restored, setRestored] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitStatus, setSubmitStatus] = useState<SubmitStatus>({ kind: "idle" });

  // Fetch homework details
  useEffect(() => {
    async function loadHW() {
      try {
        const res = await fetch(`/api/homework/${homeworkId}`);
        if (!res.ok) throw new Error("Failed to load homework");
        const data = await res.json();
        const questions = questionTexts(data.homework.questions);
        const sent = answerTexts(data.submission?.answers, questions.length), canSend = canShowEarlierAnswers(data);
        const pupilId = typeof data.pupilId === "string" ? data.pupilId : null;
        const mark = data.submission ? reviewedHomeworkScore(data.submission) : null;
        const closed = Boolean(data.submission && (data.submission.aiReviewed || data.submission.teacherScore != null));
        const draft = pupilId && canSend && !closed ? readDraft(pupilId, data.homework.id, sent) : null;
        setHomework({ id: data.homework.id, title: data.homework.title, instructions: data.homework.instructions ?? null, questions, sentBefore: Boolean(data.submission), canSend, closed, pupilId, sent, mark, words: mark === null ? null : data.submission.teacherNotes?.trim() || null });
        setAnswers(draft ?? sent);
        setRestored(Boolean(draft));
      } catch (err) {
        console.error(err);
        setHomework(null);
      } finally {
        setLoading(false);
      }
    }
    loadHW();
  }, [homeworkId]);

  function write(index: number, value: string) {
    if (!homework) return;
    const next = answers.map((answer, place) => (place === index ? value : answer));
    setAnswers(next);
    if (homework.pupilId) keepDraft(homework.pupilId, homework.id, next, homework.sent);
  }

  async function submitHomework() {
    if (!homework?.canSend || homework.closed) return;
    setSubmitStatus({ kind: "submitting" });

    try {
      // submitWithQueue tries the network first; queues to IndexedDB if offline
      // or if the request fails (5xx). The clientSubmissionId UUID it generates
      // makes replay safe — the server returns the existing record on a duplicate.
      const result = await submitWithQueue({
        type: "homework",
        endpoint: "/api/homework/submit",
        body: { homeworkId, answers },
        dedupeKey: `homework:${homeworkId}`,
      });

      if (result.status === "submitted") {
        // The server has the answers now, so the copy on the device goes.
        if (homework.pupilId) clearDraft(homework.pupilId, homework.id);
        setRestored(false);
        setSubmitStatus({ kind: "submitted" });
      } else if (result.status === "queued") {
        // Queued for later sync
        setSubmitStatus({ kind: "queued" });
      } else if (result.status === "refused") {
        setSubmitStatus({ kind: "error", message: result.message });
      } else if (result.status === "storage_error") {
        setSubmitStatus({ kind: "error", message: "This device could not save your work. Keep this page open and reconnect before leaving." });
      } else {
        setSubmitStatus({ kind: "error", message: "This submission type is unavailable offline. Reconnect and try again." });
      }
    } catch (err) {
      console.error(err);
      setSubmitStatus({
        kind: "error",
        message: "There was a problem submitting your homework. Please try again.",
      });
    }
  }

  // ── Loading / not-found states ─────────────────────────────────────────────

  const back = <InteractiveButton href="/student/homework">Back to Homework</InteractiveButton>;
  if (loading) return <main className="home"><p role="status">Loading homework…</p></main>;
  if (!homework) return (
    <main className="home" aria-labelledby="homework-heading">
      <header className="home-top"><h1 id="homework-heading">Homework</h1>{back}</header>
      <div className="home-panel" role="alert"><p>This homework could not be opened. It may have been taken away, or you may be offline.</p></div>
    </main>
  );

  const isSubmitted = submitStatus.kind === "submitted" || submitStatus.kind === "queued";

  return (
    <main className="home" aria-labelledby="homework-heading">
      <div className="max-w-4xl space-y-5">
        <header className="home-top"><h1 id="homework-heading">{homework.title}</h1>{back}</header>

        {homework.instructions && <section className="home-panel whitespace-pre-wrap" aria-label="What to do">{homework.instructions}</section>}

        {!homework.canSend && <div className="home-panel" role="alert"><p>Your earlier answers could not be loaded, so you cannot send new ones now. Open this page again.</p></div>}
        {homework.sentBefore && (homework.mark === null ? <p>Your teacher has not marked this yet.</p> : (
          <section aria-labelledby="mark-heading" className="home-panel">
            <h2 id="mark-heading">Your teacher has marked this</h2>
            <p className="home-count"><b>{homework.mark}%</b></p>
            {homework.words && <p className="whitespace-pre-wrap">{homework.words}</p>}
          </section>
        ))}
        {restored && !isSubmitted && <p role="status">This is what you wrote before on this device. It is not sent yet.</p>}
        {homework.closed && <p>These are the answers your teacher read. They cannot be changed now.</p>}
        {homework.canSend && !homework.closed && homework.sentBefore && !restored && !isSubmitted && <p>You already sent these answers. You can change them and send again.</p>}
        {homework.questions.length === 0 && <div className="home-panel"><p>Your teacher has not added questions to this homework yet.</p></div>}

        {homework.questions.map((q, idx) => (
          <section key={idx} className="home-panel" aria-labelledby={`question-${idx}`}>
            <h2 id={`question-${idx}`}>Question {idx + 1}</h2>
            <p className="whitespace-pre-wrap">{q}</p>
            <textarea
              aria-label={`Answer to question ${idx + 1}`}
              value={answers[idx]}
              onChange={(e) => write(idx, e.target.value)}
              disabled={isSubmitted || !homework.canSend || homework.closed}
              className="w-full rounded-xl border border-[var(--ll-border-strong)] bg-[var(--ll-surface)] px-4 py-3 text-base text-[var(--ll-text)]"
              placeholder="Write your answer here"
              rows={4}
            />
          </section>
        ))}

        {!isSubmitted && homework.canSend && !homework.closed && homework.questions.length > 0 && (
          <InteractiveButton primary onClick={submitHomework} disabled={submitStatus.kind === "submitting"}>
            {submitStatus.kind === "submitting" ? "Sending…" : homework.sentBefore ? "Send again" : "Hand in"}
          </InteractiveButton>
        )}

        {submitStatus.kind === "submitted" && <div className="home-panel" role="status"><p><b>Handed in</b></p>{!homework.sentBefore && <p>Your teacher has not marked this yet.</p>}</div>}
        {submitStatus.kind === "queued" && <div className="home-panel" role="status"><p><b>Saved on this device</b></p><p>Your answers are sent by themselves when you are back online.</p></div>}
        {submitStatus.kind === "error" && <div className="home-panel" role="alert"><p>{submitStatus.message}</p></div>}
      </div>
    </main>
  );
}
