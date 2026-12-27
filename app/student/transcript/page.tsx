"use client";

import { useEffect, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type Transcript = {
  id: string;
  academicYearLabel: string | null;
  grade: number;
  gpa: number | null;
  summary: Record<string, unknown> | null;
  createdAt: string;
};

type ExamAuthoritySummary = {
  publishedExamCount?: number;
  passedExamCount?: number;
  averageScorePct?: number;
  latestPublishedResultAt?: string | null;
  results?: Array<{
    examId: string;
    title: string;
    subject: string;
    grade: number;
    scorePct: number;
    passed: boolean;
    submittedAt: string | null;
    resultsPublishedAt: string | null;
  }>;
};

function summaryEntries(summary: Record<string, unknown> | null) {
  if (!summary) return [];
  return Object.entries(summary).filter(
    ([key, value]) => key !== "examAuthority" && value != null && value !== ""
  );
}

function getExamAuthoritySummary(summary: Record<string, unknown> | null): ExamAuthoritySummary | null {
  if (!summary || typeof summary.examAuthority !== "object" || summary.examAuthority == null) {
    return null;
  }
  return summary.examAuthority as ExamAuthoritySummary;
}

export default function StudentTranscriptPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<Transcript[]>([]);

  useEffect(() => {
    fetch("/api/student/transcript", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load transcript");
        setTranscripts(data.transcripts ?? []);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="home" aria-labelledby="transcript-heading">
      <header className="home-top"><div><h1 id="transcript-heading">My Transcript</h1><p>Your school-year record.</p></div></header>
      {loading ? <p className="home-panel" role="status">Loading your transcript…</p>
        : error ? <p className="home-panel home-late" role="alert">{error}</p>
        : transcripts.length === 0 ? <p className="home-panel">No transcript records are available yet. They appear when your school records your year.</p>
        : <div className="pages-stack">{transcripts.map((transcript) => <TranscriptCard key={transcript.id} transcript={transcript} />)}</div>}
    </main>
  );
}

const day = (value: string | null | undefined) => (value ? new Date(value).toLocaleDateString("en-LR", { year: "numeric", month: "long", day: "numeric" }) : "Pending");
/** A saved value as words. A group becomes "name: value" pairs, never raw computer text. */
function words(value: unknown): string {
  if (Array.isArray(value)) return value.map(words).join("; ");
  if (value && typeof value === "object") return Object.entries(value).filter(([, v]) => v != null && v !== "").map(([k, v]) => `${label(k)}: ${words(v)}`).join(", ");
  return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value ?? "");
}
const label = (key: string) => { const text = key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); };

function TranscriptCard({ transcript }: { transcript: Transcript }) {
  const entries = summaryEntries(transcript.summary);
  const exams = getExamAuthoritySummary(transcript.summary);
  return (
    <section className="home-panel" aria-labelledby={`transcript-${transcript.id}`}>
      <div><h2 id={`transcript-${transcript.id}`}>{transcript.academicYearLabel ?? "Academic Year"}</h2><small>Recorded {day(transcript.createdAt)}</small></div>
      <dl className="pages-facts">
        <div><dt>Grade</dt><dd>{transcript.grade}</dd></div>
        <div><dt>GPA</dt><dd>{transcript.gpa != null ? transcript.gpa.toFixed(2) : "Pending"}</dd></div>
        {exams && <><div><dt>Published exams</dt><dd>{exams.publishedExamCount ?? 0}</dd></div>
          <div><dt>Passed exams</dt><dd>{exams.passedExamCount ?? 0}</dd></div>
          <div><dt>Average exam score</dt><dd>{exams.averageScorePct != null ? `${exams.averageScorePct}%` : "Pending"}</dd></div>
          <div><dt>Last results</dt><dd>{day(exams.latestPublishedResultAt)}</dd></div></>}
        {entries.map(([key, value]) => <div key={key}><dt>{label(key)}</dt><dd>{words(value)}</dd></div>)}
      </dl>
      {(exams?.results?.length ?? 0) > 0 && <><h3>Exam results</h3><ul className="home-list">{exams?.results?.map((result) => <li key={result.examId} className="pages-note">
        <b>{result.title}</b><small>{subjectLabel(result.subject)}, Grade {result.grade}</small>{result.scorePct}%, {result.passed ? "passed" : "not passed"}</li>)}</ul></>}
      {entries.length === 0 && !exams && <p>No summary has been published for this year yet.</p>}
    </section>
  );
}
