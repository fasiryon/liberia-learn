"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type Question = {
  id: string;
  prompt: string;
  options: string[];
  moeCode: string;
  points: number;
};

type StartPayload = {
  attemptId: string;
  questions: Question[];
  timeLimit: number;
  title: string;
  startedAt: string;
  resumed?: boolean;
};

type SubmitPayload = {
  score: number;
  passed: boolean;
  certCode?: string;
  resultsPublished?: boolean;
  durationSeconds?: number;
  tabSwitchCount?: number;
};

export type PersistedExamSession = {
  /** The server's attempt these answers belong to. Another pupil, or a second try, has another one. */
  attemptId: string | null;
  answers: number[];
  currentIndex: number;
  startedAt: string | null;
};

export function parsePersistedExamSession(raw: string): PersistedExamSession | null {
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedExamSession>;
    return {
      attemptId: typeof parsed.attemptId === "string" ? parsed.attemptId : null,
      answers: Array.isArray(parsed.answers)
        ? parsed.answers.filter((value): value is number => typeof value === "number")
        : [],
      currentIndex:
        typeof parsed.currentIndex === "number" && parsed.currentIndex >= 0
          ? parsed.currentIndex
          : 0,
      startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null,
    };
  } catch {
    return null;
  }
}

export function persistExamSession(
  storage: Pick<Storage, "setItem">,
  key: string,
  session: PersistedExamSession
) {
  storage.setItem(key, JSON.stringify(session));
}

export function clearExamSession(
  storage: Pick<Storage, "removeItem">,
  key: string
) {
  storage.removeItem(key);
}

export default function StudentExamSessionClient({ examId }: { examId: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<StartPayload | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SubmitPayload | null>(null);
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const flagsRef = useRef<Set<string>>(new Set());
  const tabSwitchCountRef = useRef(0);
  const submissionLogRef = useRef<Array<{ type: string; at: string; detail?: string }>>([]);
  const restoredSessionRef = useRef<PersistedExamSession | null>(null);
  const sessionKey = useMemo(() => `exam_session_${examId}`, [examId]);

  const appendLog = useCallback((type: string, detail?: string) => {
    submissionLogRef.current.push({
      type,
      at: new Date().toISOString(),
      ...(detail ? { detail } : {}),
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.sessionStorage.getItem(sessionKey);
    if (!saved) return;

    // Nothing is shown yet: only the server knows whose attempt this is.
    const restored = parsePersistedExamSession(saved);
    if (restored) restoredSessionRef.current = restored;
    else clearExamSession(window.sessionStorage, sessionKey);
  }, [sessionKey]);

  useEffect(() => {
    let cancelled = false;

    fetch(`/api/student/exams/${examId}/start`, { method: "POST" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "This exam could not be opened.");
        if (cancelled) return;

        // A tablet is shared. Saved answers come back only for the attempt they were given in.
        const saved = restoredSessionRef.current;
        const restored = saved?.attemptId && saved.attemptId === data.attemptId ? saved : null;
        restoredSessionRef.current = null;
        if (restored) appendLog("session_restored");
        else if (typeof window !== "undefined") clearExamSession(window.sessionStorage, sessionKey);
        const restoredAnswers =
          restored?.answers.length === data.questions.length ? restored.answers : null;
        const restoredIndex = restoredAnswers && restored
          ? Math.min(restored.currentIndex, Math.max(data.questions.length - 1, 0))
          : 0;
        const resolvedStartedAt = data.startedAt ?? restored?.startedAt ?? new Date().toISOString();
        const elapsedSeconds = Math.max(
          0,
          Math.floor((Date.now() - new Date(resolvedStartedAt).getTime()) / 1000)
        );

        setSession(data);
        setAnswers(
          restoredAnswers ?? Array.from({ length: data.questions.length }, () => -1)
        );
        setCurrentIndex(restoredIndex);
        setStartedAt(resolvedStartedAt);
        setRemainingSeconds(Math.max((data.timeLimit ?? 60) * 60 - elapsedSeconds, 0));
        appendLog(data.resumed ? "attempt_resumed" : "attempt_started");
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [appendLog, examId, sessionKey]);

  useEffect(() => {
    if (typeof window === "undefined" || !startedAt || !session || result) return;
    persistExamSession(window.sessionStorage, sessionKey, {
      attemptId: session.attemptId,
      answers,
      currentIndex,
      startedAt,
    });
  }, [answers, currentIndex, startedAt, session, result, sessionKey]);

  const clearPersistedSession = useCallback(() => {
    if (typeof window === "undefined") return;
    clearExamSession(window.sessionStorage, sessionKey);
  }, [sessionKey]);

  const submitExam = useCallback(async () => {
    if (!session || submitting || result) return;
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch(`/api/student/exams/${examId}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attemptId: session.attemptId,
          // Blank stays blank (-1); it must never be submitted as option 0.
          answers: session.questions.map((_question, index) => (Number.isInteger(answers[index]) && answers[index] >= 0 ? answers[index] : -1)),
          questionIds: session.questions.map((question) => question.id),
          flags: Array.from(flagsRef.current),
          tabSwitchCount: tabSwitchCountRef.current,
          submissionLog: submissionLogRef.current,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 409) {
        // The server already has this exam: an earlier send arrived and only its reply was lost.
        clearPersistedSession();
        setSession(null);
        setError("This exam is already handed in. Your teacher can show you the result.");
        return;
      }
      if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : "The exam could not be sent.");
      setResult(data);
      clearPersistedSession();
    } catch (err) {
      // A lost connection is a TypeError with the browser's own words.
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : "There is no connection, so your exam is not sent yet.");
    } finally {
      setSubmitting(false);
    }
  }, [answers, clearPersistedSession, examId, result, session, submitting]);

  // When the time is over the answers are sent once. If that fails they stay on the device, and are sent again
  // when the connection is back or when the pupil presses the button. Never in a loop.
  const timeUp = Boolean(session) && remainingSeconds <= 0;
  const submitRef = useRef(submitExam);
  submitRef.current = submitExam;
  useEffect(() => {
    if (!timeUp || result) return;
    const send = () => void submitRef.current();
    send();
    window.addEventListener("online", send);
    return () => window.removeEventListener("online", send);
  }, [timeUp, result]);

  useEffect(() => {
    if (!session || result || timeUp) return;
    const timer = window.setInterval(() => setRemainingSeconds((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [result, session, timeUp]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        flagsRef.current.add("tab_switch");
        tabSwitchCountRef.current += 1;
        appendLog("tab_hidden", `count:${tabSwitchCountRef.current}`);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [appendLog]);

  const question = session?.questions[currentIndex] ?? null;
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const total = session?.questions.length ?? 0;
  const open = session ? session.questions.flatMap((_question, index) => (answers[index] >= 0 ? [] : [index + 1])) : [];
  const selectedAnswer = question ? answers[currentIndex] : -1;

  if (loading) return <main className="home"><p role="status">Opening your exam…</p></main>;
  if (!session && !result) return (
    <main className="home" aria-labelledby="exam-heading">
      <header className="home-top"><h1 id="exam-heading">Exam</h1><InteractiveButton href="/student/exams">Back to Exams</InteractiveButton></header>
      <div className="home-panel" role="alert"><p>{error ?? "This exam could not be opened."}</p></div>
    </main>
  );
  if (result) return (
    <main className="home" aria-labelledby="exam-heading">
      <div className="max-w-4xl space-y-5">
        <header className="home-top"><h1 id="exam-heading">{result.passed ? "You passed" : "Your exam is handed in"}</h1></header>
        <section className="home-panel" aria-label="Your result">
          <p className="home-count"><b>{Math.round(result.score * 100)}%</b></p>
          <p>{result.passed ? "You earned a certificate." : "This is below the pass mark. Ask your teacher what to practise next."}</p>
          <p>{result.resultsPublished ? "This result is on your official record." : "Your school checks results before they go on your official record."}</p>
          {result.certCode && <p>Certificate code: <b>{result.certCode}</b></p>}
          <small>Time taken: {Math.round((result.durationSeconds ?? 0) / 60)} minutes. Times you left this page: {result.tabSwitchCount ?? 0}.</small>
          <div className="pages-links"><InteractiveButton href="/student/exams">Back to Exams</InteractiveButton>{result.certCode && <InteractiveButton primary href="/student/certifications">See my certificates</InteractiveButton>}</div>
        </section>
      </div>
    </main>
  );

  return (
    <main className="home" aria-labelledby="exam-heading">
      <div className="max-w-4xl space-y-5">
        <header className="home-top">
          <div><h1 id="exam-heading">{session?.title}</h1><p>Formal exam. Leaving this page is written down for your school.</p></div>
          <p className="home-panel" role="timer" aria-label="Time left"><b>{minutes}:{seconds.toString().padStart(2, "0")} left</b></p>
        </header>
        {error && <div className="home-panel" role="alert"><p>{error}</p><p>Your answers are still on this device.</p></div>}
        {timeUp ? <section className="home-panel" aria-labelledby="exam-over"><h2 id="exam-over">The time is over</h2>
          <p role="status">{submitting ? "Sending your answers…" : "Your answers are not sent yet. Keep this page open."}</p>
          {!submitting && <InteractiveButton primary onClick={() => void submitExam()}>Send my answers</InteractiveButton>}</section>
        : confirmingSubmit ? <section className="home-panel" aria-labelledby="exam-confirm"><h2 id="exam-confirm" tabIndex={-1} ref={(node) => node?.focus()}>Hand in your exam?</h2>
          <p>You cannot change your answers after this.</p>
          <div className="pages-links"><InteractiveButton onClick={() => setConfirmingSubmit(false)}>Look again</InteractiveButton>
            <InteractiveButton primary onClick={() => { appendLog("submit_confirmed"); setConfirmingSubmit(false); void submitExam(); }}>Yes, hand in</InteractiveButton></div></section>
        : question && <section className="home-panel" aria-label={`Question ${currentIndex + 1} of ${total}`}>
          <p><b>Question {currentIndex + 1} of {total}</b></p>
          <progress className="exam-progress" value={total - open.length} max={Math.max(1, total)} aria-label="Questions answered" />
          <fieldset className="exam-options" disabled={submitting}>
            <legend className="whitespace-pre-wrap">{question.prompt}</legend>
            {question.options.map((option, optionIndex) => <label key={optionIndex}>
              <input type="radio" name={`exam-${question.id}`} checked={selectedAnswer === optionIndex} onChange={() => setAnswers((prev) => prev.map((answer, place) => (place === currentIndex ? optionIndex : answer)))} />
              <span>{option}</span></label>)}
          </fieldset>
          <div className="pages-links">
            <InteractiveButton onClick={() => setCurrentIndex((prev) => Math.max(0, prev - 1))} disabled={currentIndex === 0}>Previous</InteractiveButton>
            {currentIndex < total - 1 && <InteractiveButton primary={open.length > 0} onClick={() => setCurrentIndex((prev) => Math.min(total - 1, prev + 1))}>Next</InteractiveButton>}
            {open.length === 0 && <InteractiveButton primary disabled={submitting} onClick={() => setConfirmingSubmit(true)}>{submitting ? "Sending…" : "Hand in exam"}</InteractiveButton>}
          </div>
          {open.length > 0 && <small>Still to answer: {open.join(", ")}</small>}
        </section>}
      </div>
    </main>
  );
}
