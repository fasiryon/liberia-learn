"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { useAssignmentPolling } from "@/lib/hooks/useAssignmentPolling";
import { completedScoreLabel, isNewSubmission, sortSubmissionsNewestFirst } from "@/lib/assignments/pollingPresentation";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type ProgressRecord = {
  id: string;
  contentId: string;
  title: string;
  subject: string;
  completedAt: string | null;
  startedAt: string | null;
  scheduledDate: string;
  quizScore: number | null;
};

type TrendsData = {
  recentScores: number[];
  scoreTrend: "improving" | "declining" | "stable";
  subjectAvg: Array<{ subject: string; avg: number }>;
  lastActiveDaysAgo: number | null;
  lessonsThisWeek: number;
  lessonsThisMonth: number;
};

type SubmissionRecord = {
  id: string;
  assignmentId: string;
  assignmentTitle: string;
  className: string;
  subject: string;
  points: number;
  dueAt: string | null;
  submittedAt: string | null;
  score: number | null;
  feedback: string;
  content: string;
};

export default function TeacherStudentDetailPage() {
  const params = useParams();
  const studentId = params.studentId as string;
  const [student, setStudent] = useState<{ id: string; name: string; email: string } | null>(null);
  const [records, setRecords] = useState<ProgressRecord[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [trends, setTrends] = useState<TrendsData | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [refreshingSubmissions, setRefreshingSubmissions] = useState(false);
  const [hasNewSubmission, setHasNewSubmission] = useState(false);
  const submissionCountRef = useRef<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadStudent = useCallback(async (source: "page" | "poll" | "manual" = "page") => {
    const query = new URLSearchParams({ source });
    if (submissionCountRef.current !== null) {
      query.set("previousSubmissionCount", String(submissionCountRef.current));
    }
    const response = await fetch(`/api/teacher/students/${studentId}?${query.toString()}`, { cache: "no-store" });
    const d = await response.json();
    if (!response.ok || d.error) throw new Error(d.error ?? "Failed to load student");
    setStudent(d.student);
    setRecords(d.records || []);
    setTrends(d.trends ?? null);
    const nextSubmissions = (d.submissions || []) as SubmissionRecord[];
    if (submissionCountRef.current !== null && nextSubmissions.length > submissionCountRef.current) {
      setHasNewSubmission(true);
    }
    submissionCountRef.current = nextSubmissions.length;
    setSubmissions(sortSubmissionsNewestFirst(nextSubmissions));
    setLastCheckedAt(d.serverTime ?? new Date().toISOString());
    setError(null);
  }, [studentId]);

  useEffect(() => {
    loadStudent("page")
      .catch((loadError: Error) => {
        setError(loadError.message);
      })
      .finally(() => setLoading(false));
  }, [loadStudent]);

  const { manualRefresh } = useAssignmentPolling(() => loadStudent("poll"));

  async function refreshSubmissions() {
    setRefreshingSubmissions(true);
    try {
      await manualRefresh();
    } finally {
      setRefreshingSubmissions(false);
    }
  }

  function reviewSubmission(assignmentId: string) {
    setHasNewSubmission(false);
    window.location.href = `/teacher/assignments?assignmentId=${assignmentId}`;
  }

  function formatCheckedAt() {
    if (!lastCheckedAt) return "not checked yet";
    return new Date(lastCheckedAt).toLocaleTimeString("en-LR", { hour: "numeric", minute: "2-digit" });
  }

  if (loading) return <div className="home" role="status"><section className="home-panel"><p>Loading student…</p></section></div>;
  if (error && !student) return <div className="home"><div className="home-unsent" data-problem role="alert"><p>{error}</p><InteractiveButton onClick={() => { setLoading(true); loadStudent("page").catch((again: Error) => setError(again.message)).finally(() => setLoading(false)); }}>Try again</InteractiveButton></div></div>;

  const bySubject: Record<string, { completed: number; total: number }> = {};
  for (const r of records) {
    bySubject[r.subject] ??= { completed: 0, total: 0 };
    bySubject[r.subject].total++;
    if (r.completedAt) bySubject[r.subject].completed++;
  }
  const active = trends?.lastActiveDaysAgo;

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>{student?.name || "Student"}</h1><p>{student?.email}</p></div>
        <InteractiveButton href={`/teacher/student/${studentId}`}>Homework and marks</InteractiveButton>
      </header>
      {error && <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>}
      {hasNewSubmission && <div className="home-unsent" role="status"><p>New submission received</p></div>}

      {trends && <dl className="staff-counts">
        <div><dt>Lessons this week</dt><dd>{trends.lessonsThisWeek}</dd></div>
        <div><dt>Lessons this month</dt><dd>{trends.lessonsThisMonth}</dd></div>
        <div><dt>Last active</dt><dd>{active == null ? "No data yet" : active === 0 ? "Today" : active === 1 ? "Yesterday" : `${active} days ago`}</dd></div>
      </dl>}

      <div className="staff-stack">
        <section className="home-panel" aria-labelledby="submissions">
          <div className="staff-top">
            <div><h2 id="submissions">Assignment submissions</h2><small>Last checked: {formatCheckedAt()}</small></div>
            <InteractiveButton onClick={refreshSubmissions} disabled={refreshingSubmissions}>{refreshingSubmissions ? "Refreshing..." : "Refresh submissions"}</InteractiveButton>
          </div>
          {submissions.length === 0 ? <p>No assignment submissions yet.</p>
            : <ul className="staff-list">{submissions.map((submission) => <li key={submission.id} className="home-row staff-row">
              <span><b>{submission.assignmentTitle}</b><small>{subjectLabel(submission.subject)} · {submission.submittedAt ? `Handed in ${new Date(submission.submittedAt).toLocaleString("en-LR")}` : "Not submitted yet"}</small></span>
              {isNewSubmission(submission.submittedAt) && <span className="staff-tag">New</span>}
              <span className="staff-tag">{completedScoreLabel(submission) ?? "To mark"}</span>
              <InteractiveButton onClick={() => reviewSubmission(submission.assignmentId)}>Review</InteractiveButton>
            </li>)}</ul>}
        </section>

        <section className="home-panel" aria-labelledby="quizzes">
          <h2 id="quizzes">Quiz scores</h2>
          {!trends || (trends.recentScores.length === 0 && trends.subjectAvg.length === 0) ? <p>No quiz data available yet.</p> : <>
            {trends.recentScores.length > 0 && <p>Recent scores: {trends.recentScores.map((score) => `${score}%`).join(", ")} · <b>{trends.scoreTrend === "improving" ? "Improving" : trends.scoreTrend === "declining" ? "Going down" : "Steady"}</b></p>}
            {trends.subjectAvg.length > 0 && <ul className="staff-list">{trends.subjectAvg.map(({ subject, avg }) => <li key={subject} className="home-row staff-row"><span>{subjectLabel(subject)}</span><span className="staff-end"><b>{avg}%</b><small>Average</small></span></li>)}</ul>}
          </>}
        </section>

        <section className="home-panel" aria-labelledby="work">
          <h2 id="work">Lessons</h2>
          {records.length === 0 ? <p>No work assigned yet.</p> : <>
            <ul className="staff-list">{Object.entries(bySubject).map(([subject, { completed, total }]) => <li key={subject} className="staff-item">
              <span className="staff-top"><b>{subjectLabel(subject)}</b><small>{completed} of {total} finished</small></span>
              <progress className="staff-bar" value={completed} max={total} aria-label={`${subjectLabel(subject)}, lessons finished`} />
            </li>)}</ul>
            <ul className="staff-list">{records.map((r) => <li key={r.id} className="home-row staff-row">
              <span><b>{r.title}</b><small>{subjectLabel(r.subject)} · {new Date(r.scheduledDate).toLocaleDateString("en-LR")}{r.quizScore !== null && ` · Quiz: ${r.quizScore}%`}</small></span>
              <span className="staff-tag">{r.completedAt ? "Finished" : r.startedAt ? "In progress" : "Not started"}</span>
              {r.completedAt && <InteractiveButton href={`/teacher/lesson/${r.contentId}?studentId=${studentId}`}>Review</InteractiveButton>}
            </li>)}</ul>
          </>}
        </section>
      </div>
    </div>
  );
}
