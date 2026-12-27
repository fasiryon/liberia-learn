"use client";

import { useEffect, useMemo, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";

type Gap = {
  strand: string;
  subject: string;
  grade: number;
  averageScore: number;
  attemptCount: number;
  lastAttemptAt: string;
};

type PracticeQuestion = {
  id: string;
  prompt: string;
  options: string[];
  hintText: string;
};

type PracticeSet = {
  strand: string;
  difficultyTier: string;
  questions: PracticeQuestion[];
  generatedAt: string;
  practiceSetId: string;
};

type SubmissionResult = {
  score: number;
  passed: boolean;
  nextTier: string;
};

function inferTier(averageScore: number): string {
  if (averageScore < 0.4) return "remedial";
  if (averageScore < 0.7) return "standard";
  return "stretch";
}

const LEVEL: Record<string, string> = { remedial: "Start from the basics", standard: "Keep building", stretch: "A bigger challenge" };

function formatPercent(score: number): string {
  return `${Math.round(score * 100)}%`;
}

const NOT_LOADED = "Your practice did not load. Check your connection and try again.";
const NOT_SENT = "Your answers were not sent. They are still here. Check your connection, then tap your last answer again.";
/** A lost connection is a TypeError whose words differ in each browser, so the pupil reads ours. */
const problemText = (error: unknown, fallback: string) => error instanceof Error && !(error instanceof TypeError) && error.message ? error.message : fallback;

export default function AdaptivePracticeClient() {
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeGap, setActiveGap] = useState<Gap | null>(null);
  const [practice, setPractice] = useState<PracticeSet | null>(null);
  const [answers, setAnswers] = useState<number[]>([]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadGaps() {
      try {
        setLoading(true);
        setError(null);
        const response = await fetch("/api/student/adaptive/gaps", { cache: "no-store" });
        if (!response.ok) {
          throw new Error(NOT_LOADED);
        }
        const payload = await response.json();
        if (!cancelled) {
          setGaps(payload.gaps ?? []);
        }
      } catch (fetchError: any) {
        if (!cancelled) {
          setError(
            problemText(fetchError, NOT_LOADED)
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadGaps().catch((loadError) => {
      console.error("[student.adaptive.loadGaps]", loadError);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const currentQuestion = useMemo(
    () => practice?.questions?.[questionIndex] ?? null,
    [practice, questionIndex]
  );

  async function startPractice(gap: Gap) {
    try {
      setError(null);
      setResult(null);
      setPractice(null);
      setAnswers([]);
      setQuestionIndex(0);
      setActiveGap(gap);

      const response = await fetch("/api/student/adaptive/practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strandCode: gap.strand,
          difficultyTier: inferTier(gap.averageScore),
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(
          payload?.error ?? NOT_LOADED
        );
      }

      const payload = await response.json();
      setPractice(payload.practice ?? null);
    } catch (practiceError: any) {
      console.error("[student.adaptive.startPractice]", practiceError);
      setError(
        problemText(practiceError, NOT_LOADED)
      );
    }
  }

  async function selectAnswer(optionIndex: number) {
    if (!practice || !currentQuestion) {
      return;
    }

    const nextAnswers = [...answers];
    nextAnswers[questionIndex] = optionIndex;
    setAnswers(nextAnswers);

    if (questionIndex < practice.questions.length - 1) {
      setQuestionIndex(questionIndex + 1);
      return;
    }

    try {
      setError(null);
      setSubmitting(true);
      const response = await fetch("/api/student/adaptive/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          strandCode: practice.strand,
          practiceSetId: practice.practiceSetId,
          answers: nextAnswers,
        }),
      });

      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(
          payload?.error ?? NOT_SENT
        );
      }

      const payload = await response.json();
      setResult(payload);
    } catch (submitError: any) {
      console.error("[student.adaptive.submit]", submitError);
      setError(
        problemText(submitError, NOT_SENT)
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="home pages-narrow" aria-labelledby="practice-heading">
      <header className="home-top"><div><h1 id="practice-heading">My practice</h1><p>Short practice for the topics where you need it most.</p></div>
        {practice && <InteractiveButton onClick={() => { setPractice(null); setResult(null); setError(null); }}>All my topics</InteractiveButton>}</header>
      <div className="pages-stack">
        {error && <p className="home-panel home-late" role="alert">{error}</p>}
        {loading ? <p className="home-panel" role="status">Loading your topics…</p>
          : practice && result ? (
            <section className="home-panel" aria-labelledby="practice-result" role="status">
              <h2 id="practice-result">{result.passed ? "Well done" : "Good try. A little more practice will help"}</h2>
              <p>You got {formatPercent(result.score)} on this practice.</p>
              {LEVEL[result.nextTier] && <p>Next time: {LEVEL[result.nextTier].toLowerCase()}.</p>}
              <InteractiveButton primary onClick={() => { setPractice(null); setResult(null); }}>Choose another topic</InteractiveButton>
            </section>
          ) : practice && currentQuestion ? (
            <section className="home-panel" aria-labelledby="practice-question">
              <div className="pages-top"><b>{practice.strand}</b><span>Question {questionIndex + 1} of {practice.questions.length}</span></div>
              <h2 id="practice-question">{currentQuestion.prompt}</h2>
              <div className="pages-choices" role="group" aria-labelledby="practice-question">{currentQuestion.options.map((option, optionIndex) => (
                <button key={`${currentQuestion.id}-${optionIndex}`} type="button" onClick={() => selectAnswer(optionIndex)} disabled={submitting}><b>{String.fromCharCode(65 + optionIndex)}</b><span>{option}</span></button>
              ))}</div>
              {submitting && <p role="status">Sending your answers…</p>}
            </section>
          ) : gaps.length === 0 ? !error && <p className="home-panel">Nothing to practise right now. New topics appear here after your quizzes.</p>
          : <ul className="pages-list">{gaps.map((gap) => (
            <li key={`${gap.subject}-${gap.strand}`} className="pages-row">
              <SubjectPicture subject={gap.subject} />
              <div><b>{gap.strand}</b><br /><small>{subjectLabel(gap.subject)}. Your average so far is {formatPercent(gap.averageScore)}. {LEVEL[inferTier(gap.averageScore)]}.</small></div>
              <InteractiveButton primary aria-label={`Practise ${gap.strand}`} onClick={() => startPractice(gap)}>Practise</InteractiveButton>
            </li>
          ))}</ul>}
      </div>
    </main>
  );
}
