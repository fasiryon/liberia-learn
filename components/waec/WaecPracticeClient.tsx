"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type ClientQuestion = { id: string; topicId: string; topicName: string; prompt: string; options: string[] };
type Session = { subjectId: string; subjectName: string; questions: ClientQuestion[] };
type Result = {
  score: number; correct: number; total: number;
  topics: { topicId: string; topicName: string; correct: number; total: number }[];
  review: { id: string; prompt: string; options: string[]; correctIndex: number; chosen: number | null; explanation: string | null }[];
};

function fmt(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

export function WaecPracticeClient({ slug, subjectName }: { slug: string; subjectName: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [idx, setIdx] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/student/waec/${slug}/practice`, { cache: "no-store" })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(await r.json().catch(() => ({})))))
      .then((s: Session) => { if (active) setSession(s); })
      .catch((e) => { if (active) setLoadError(e?.error ?? "Could not load practice questions."); });
    return () => { active = false; };
  }, [slug]);

  useEffect(() => {
    if (session && !result) {
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      return () => { if (timerRef.current) clearInterval(timerRef.current); };
    }
  }, [session, result]);

  const total = session?.questions.length ?? 0;
  const answeredCount = Object.keys(answers).length;
  const targetSeconds = total * 90; // ~90s/question, WAEC-like pacing

  const submit = useCallback(async () => {
    if (!session) return;
    setSubmitting(true);
    setSendError(null);
    try {
      const res = await fetch(`/api/student/waec/${slug}/practice`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: session.questions.map((q) => ({ id: q.id, chosen: answers[q.id] ?? null })) }),
      });
      const payload = await res.json();
      if (!res.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Could not submit. Reload to start a new attempt.");
      setResult(payload);
    } catch (error) { setSendError(error instanceof Error && error.message !== "Failed to fetch" ? error.message : "Your answers were not sent. They are still here. Check your connection and try again."); }
    finally { setSubmitting(false); }
  }, [session, answers, slug]);

  const back = <InteractiveButton href={`/student/waec/${slug}`}>Back to {subjectName}</InteractiveButton>;
  if (loadError) return <section className="home-panel"><p role="alert">{loadError}</p>{back}</section>;
  if (!session) return <p className="home-panel" role="status">Getting your questions…</p>;

  if (result) {
    return (
      <div className="pages-stack">
        <section className="home-panel" aria-labelledby="waec-score" role="status">
          <h2 id="waec-score">Your practice score</h2>
          <p className="waec-score">{result.score}%</p>
          <p>{result.correct} of {result.total} right, in {fmt(seconds)}. This is practice. It is not a WAEC result.</p>
        </section>
        <section className="home-panel" aria-labelledby="waec-by-topic">
          <h2 id="waec-by-topic">By topic</h2>
          <dl className="pages-facts">{result.topics.map((t) => <div key={t.topicId}><dt>{t.topicName}</dt><dd>{t.correct} of {t.total}</dd></div>)}</dl>
        </section>
        <section className="home-panel" aria-labelledby="waec-review">
          <h2 id="waec-review">Look at each answer</h2>
          <ol className="pages-stack">{result.review.map((q, i) => (
            <li key={q.id} className="pages-note">
              <h3>{i + 1}. {q.prompt}</h3>
              <ul className="waec-answers">{q.options.map((opt, oi) => {
                const right = oi === q.correctIndex, chosen = oi === q.chosen;
                return <li key={oi} data-right={right || undefined}>
                  {right ? <CheckCircle2 aria-hidden="true" size={20} /> : chosen ? <XCircle aria-hidden="true" size={20} /> : <span />}
                  <span>{opt}{right && <b> Right answer</b>}{chosen && <b> Your answer</b>}</span>
                </li>;
              })}</ul>
              {q.chosen === null && <p>You did not answer this one.</p>}
              {q.explanation && <p>{q.explanation}</p>}
            </li>
          ))}</ol>
        </section>
        <div className="pages-links"><InteractiveButton primary onClick={() => location.reload()}>Practise again</InteractiveButton>{back}</div>
      </div>
    );
  }

  const q = session.questions[idx];
  if (!q) return <section className="home-panel"><p>There are no practice questions for {subjectName} yet.</p>{back}</section>;
  return (
    <div className="pages-stack">
      {sendError && <p className="home-panel home-late" role="alert">{sendError}</p>}
      <div className="pages-top"><b>Question {idx + 1} of {total}</b><span>{fmt(seconds)}{seconds > targetSeconds && ". Slower than the real exam"}</span></div>
      <progress className="waec-progress" value={idx + 1} max={total} aria-label="Questions seen" />
      <section className="home-panel" aria-labelledby="waec-question">
        <small>{q.topicName}</small>
        <h2 id="waec-question">{q.prompt}</h2>
        <div className="pages-choices" role="group" aria-labelledby="waec-question">{q.options.map((opt, oi) => (
          <button key={oi} type="button" aria-pressed={answers[q.id] === oi} onClick={() => setAnswers((a) => ({ ...a, [q.id]: oi }))}><b>{String.fromCharCode(65 + oi)}</b><span>{opt}</span></button>
        ))}</div>
      </section>
      <div className="pages-top">
        <InteractiveButton onClick={() => setIdx((i) => Math.max(0, i - 1))} disabled={idx === 0}>Back</InteractiveButton>
        {idx < total - 1
          ? <InteractiveButton primary onClick={() => setIdx((i) => Math.min(total - 1, i + 1))}>Next</InteractiveButton>
          : <InteractiveButton primary onClick={submit} disabled={submitting || answeredCount === 0}>{submitting ? "Sending…" : `Finish (${answeredCount} of ${total} answered)`}</InteractiveButton>}
      </div>
    </div>
  );
}
