// app/student/homework/[id]/page.tsx
// NR-14A: wired to submitWithQueue — works offline, replays on reconnect.
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { submitWithQueue } from "@/lib/offline/submitWithQueue";
import { answerTexts, canShowEarlierAnswers, questionTexts } from "@/lib/homework/questions";

interface Homework {
  id: string;
  title: string;
  instructions: string | null;
  questions: string[];
  /** This student has already sent answers. */
  sentBefore: boolean;
  /** False when earlier answers exist but cannot be shown. Sending is then blocked, because it would replace them. */
  canSend: boolean;
}

type SubmitStatus =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "submitted"; score?: number; feedback?: string }
  | { kind: "queued" }
  | { kind: "error"; message: string };

export default function StudentHomeworkTake({
  params,
}: {
  params: { id: string };
}) {
  const router = useRouter();
  const homeworkId = params.id;

  const [homework, setHomework] = useState<Homework | null>(null);
  const [answers, setAnswers] = useState<string[]>([]);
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
        setHomework({ id: data.homework.id, title: data.homework.title, instructions: data.homework.instructions ?? null, questions, sentBefore: Boolean(data.submission), canSend: canShowEarlierAnswers(data) });
        setAnswers(answerTexts(data.submission?.answers, questions.length));
      } catch (err) {
        console.error(err);
        setHomework(null);
      } finally {
        setLoading(false);
      }
    }
    loadHW();
  }, [homeworkId]);

  async function submitHomework() {
    if (!homework?.canSend) return;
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
        const data = result.data as { ok?: boolean; submission?: unknown; score?: number; feedback?: string };
        setSubmitStatus({
          kind: "submitted",
          score: data?.score,
          feedback: data?.feedback,
        });
      } else if (result.status === "queued") {
        // Queued for later sync
        setSubmitStatus({ kind: "queued" });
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

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)] p-6">
        <p>Loading homework…</p>
      </div>
    );
  }

  if (!homework) {
    return (
      <main className="min-h-screen bg-[var(--ll-bg)] p-6 text-[var(--ll-text)]">
        <div className="max-w-3xl mx-auto space-y-4">
          <button
            type="button"
            onClick={() => router.back()}
            className="inline-flex items-center rounded-full border border-[var(--ll-border)] px-4 py-2 text-sm text-[var(--ll-text)] hover:bg-[var(--ll-surface)] transition-colors"
          >
            ← Back to class list
          </button>
          <p className="text-red-500">Homework not found.</p>
        </div>
      </main>
    );
  }

  // ── Submitted / queued result banner ──────────────────────────────────────

  const isSubmitted = submitStatus.kind === "submitted" || submitStatus.kind === "queued";

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] p-6 text-[var(--ll-text)]">
      <div className="max-w-3xl mx-auto space-y-6">
        <button
          type="button"
          onClick={() => router.back()}
          className="inline-flex items-center rounded-full border border-[var(--ll-border)] px-4 py-2 text-sm text-[var(--ll-text)] hover:bg-[var(--ll-surface)] transition-colors"
        >
          ← Back to class list
        </button>

        <h1 className="text-2xl font-bold">{homework.title}</h1>

        <p className="text-[var(--ll-text)] whitespace-pre-wrap">{homework.instructions}</p>

        {!homework.canSend && (
          <p role="alert" className="text-sm text-red-400">Your earlier answers could not be loaded, so you cannot send new ones now. Open this page again.</p>
        )}
        {homework.canSend && homework.sentBefore && !isSubmitted && (
          <p className="text-sm text-[var(--ll-text-muted)]">You already sent these answers. You can change them and send again.</p>
        )}
        {homework.questions.length === 0 && (
          <p className="text-sm text-[var(--ll-text-muted)]">Your teacher has not added questions to this homework yet.</p>
        )}

        {/* Questions */}
        <div className="space-y-6 mt-6">
          {homework.questions.map((q, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4"
            >
              <p className="font-medium text-[var(--ll-text)] mb-2">Question {idx + 1}</p>
              <p className="text-[var(--ll-text)] text-sm whitespace-pre-wrap">{q}</p>
              <textarea
                aria-label={`Answer to question ${idx + 1}`}
                value={answers[idx]}
                onChange={(e) =>
                  setAnswers((prev) => {
                    const updated = [...prev];
                    updated[idx] = e.target.value;
                    return updated;
                  })
                }
                disabled={isSubmitted || !homework.canSend}
                className="mt-3 w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-3 text-sm text-[var(--ll-text)] focus:border-emerald-400 focus:ring-emerald-400 disabled:opacity-60"
                placeholder="Type your answer…"
                rows={4}
              />
            </div>
          ))}
        </div>

        {/* Submit button */}
        {!isSubmitted && homework.canSend && homework.questions.length > 0 && (
          <button
            onClick={submitHomework}
            disabled={submitStatus.kind === "submitting"}
            className="rounded-xl bg-[var(--ll-yellow)] px-5 py-2 text-[var(--ll-bg)] font-semibold hover:opacity-90 disabled:opacity-40"
          >
            {submitStatus.kind === "submitting" ? "Submitting…" : homework.sentBefore ? "Send again" : "Submit homework"}
          </button>
        )}

        {/* Result banners */}
        {submitStatus.kind === "submitted" && (
          <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
            <p className="text-emerald-400 font-semibold">Submitted ✓</p>
            {submitStatus.score !== undefined && (
              <p className="text-[var(--ll-text)] text-sm mt-1">
                Score: {submitStatus.score}/100
              </p>
            )}
            {submitStatus.feedback && (
              <p className="text-[var(--ll-text)] text-sm mt-2 whitespace-pre-wrap">
                {submitStatus.feedback}
              </p>
            )}
          </div>
        )}

        {submitStatus.kind === "queued" && (
          <div className="mt-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4">
            <p className="text-amber-400 font-semibold">Saved offline ✓</p>
            <p className="text-[var(--ll-text)] text-sm mt-1">
              Your answers have been saved. They will be submitted automatically when you&apos;re back online.
            </p>
          </div>
        )}

        {submitStatus.kind === "error" && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
            <p className="text-red-400 text-sm">{submitStatus.message}</p>
          </div>
        )}
      </div>
    </main>
  );
}
