"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { useAssignmentPolling } from "@/lib/hooks/useAssignmentPolling";
import { markOutOf } from "@/lib/assignments/marks";
import { dueText } from "@/lib/learner-experience/todayPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type AssignmentRow = {
  id: string;
  title: string;
  description: string;
  className: string;
  subject: string;
  dueAt: string | null;
  createdAt: string;
  points: number;
  isNew: boolean;
  isOverdue: boolean;
  submission: { id: string; score: number | null; turnedInAt: string | null } | null;
};

type AssignmentResponse = {
  assignments: AssignmentRow[];
  count: number;
  newCount: number;
  serverTime?: string;
};

function formatTime(value: string | null) {
  if (!value) return "not checked yet";
  return new Date(value).toLocaleTimeString("en-LR", { hour: "numeric", minute: "2-digit" });
}

export default function StudentAssignmentsPage() {
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showNewBanner, setShowNewBanner] = useState(false);
  const lastCountRef = useRef<number | null>(null);
  const bannerTimerRef = useRef<NodeJS.Timeout | null>(null);

  const readAssignments = useCallback(async (source: "poll" | "manual" = "poll") => {
    const previousCount = lastCountRef.current;
    const query = new URLSearchParams({ source });
    if (previousCount !== null) query.set("previousCount", String(previousCount));

    const response = await fetch(`/api/student/assignments?${query.toString()}`, { cache: "no-store" });
    const data = (await response.json()) as AssignmentResponse & { error?: string };
    if (!response.ok) throw new Error(data.error ?? "Failed to load assignments");

    if (previousCount !== null && data.count > previousCount) {
      setShowNewBanner(true);
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => setShowNewBanner(false), 10000);
    }

    lastCountRef.current = data.count;
    setAssignments(data.assignments ?? []);
    setLastUpdatedAt(data.serverTime ?? new Date().toISOString());
    setFailed(false);
    setLoading(false);
  }, []);

  // A failed read must not leave the pupil waiting, or look like "no work".
  const fetchAssignments = useCallback((source: "poll" | "manual" = "poll") => readAssignments(source).catch((error) => { setFailed(true); setLoading(false); throw error; }), [readAssignments]);

  const { manualRefresh } = useAssignmentPolling(() => fetchAssignments("poll"));

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await manualRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  function scrollToNew() {
    setShowNewBanner(false);
    document.querySelector("[data-new-assignment='true']")?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "center",
    });
  }

  const handedIn = (assignment: AssignmentRow) => Boolean(assignment.submission?.turnedInAt);
  const todo = assignments.filter((assignment) => !handedIn(assignment));
  const sent = assignments.filter(handedIn);
  const row = (assignment: AssignmentRow) => {
    const score = assignment.submission?.score ?? null;
    return <li key={assignment.id} data-new-assignment={assignment.isNew ? "true" : undefined}>
      <Link className="pages-row" href={`/student/assignments/${assignment.id}`}>
        <SubjectPicture subject={assignment.subject} />
        <div>
          <b>{assignment.title}</b>
          <small>{[assignment.isNew ? "New" : null, subjectLabel(assignment.subject), assignment.className].filter(Boolean).join(" · ")}</small>
          {assignment.description ? <p className="line-clamp-2">{assignment.description}</p> : null}
        </div>
        <p className={`pages-marked${assignment.isOverdue && !handedIn(assignment) ? " home-late" : ""}`}>
          {!handedIn(assignment) ? dueText(assignment) : score === null ? "Not marked yet" : `Mark: ${markOutOf(score, assignment.points)}`}
        </p>
      </Link>
    </li>;
  };

  return (
    <main className="home" aria-labelledby="assignments-heading">
      <header className="home-top">
        <div>
          <h1 id="assignments-heading">Assignments</h1>
          <p>Work your teachers gave you. Last updated: {formatTime(lastUpdatedAt)}</p>
        </div>
        <div className="pages-links">
          <InteractiveButton href="/student/homework">Homework</InteractiveButton>
          <InteractiveButton onClick={handleRefresh} disabled={refreshing}>{refreshing ? "Refreshing…" : "Refresh"}</InteractiveButton>
        </div>
      </header>

      {showNewBanner ? <div className="home-panel mb-4" role="status"><p>New assignment available</p><InteractiveButton onClick={scrollToNew}>View</InteractiveButton></div> : null}
      {failed ? <div className="home-panel mb-4" role="alert"><p>{assignments.length ? "This list could not be updated, so it may be out of date." : "Your assignments could not be loaded. This does not mean you have none."}</p></div> : null}

      {loading ? <p role="status">Loading your assignments…</p> : failed && assignments.length === 0 ? null : <>
        <section aria-labelledby="assignments-todo">
          <h2 id="assignments-todo">To do</h2>
          {todo.length === 0 ? <div className="home-panel mt-3"><p>{assignments.length === 0 ? "No assignments yet. Your teacher will put work here." : "Nothing to do. You handed everything in."}</p></div> : <ul className="pages-list mt-3">{todo.map(row)}</ul>}
        </section>
        {sent.length > 0 && <section className="mt-7" aria-labelledby="assignments-sent"><h2 id="assignments-sent">Handed in</h2><ul className="pages-list mt-3">{sent.map(row)}</ul></section>}
      </>}
    </main>
  );
}
