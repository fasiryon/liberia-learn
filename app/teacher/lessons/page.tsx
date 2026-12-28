"use client";

import { useEffect, useRef, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type MyLesson = {
  id: string;
  contentId: string;
  title: string | null;
  grade: number;
  subject: string;
  status: string;
  editReviewStatus: string | null;
  createdAt: string;
};

type SharedLesson = {
  shareId: string;
  id: string;
  contentId: string;
  title: string | null;
  grade: number;
  subject: string;
  status: string;
  sharedByName: string | null;
  sharedAt: string;
};

type SchoolLesson = {
  id: string;
  contentId: string;
  title: string | null;
  grade: number;
  subject: string;
  lessonVersion: number;
  editedBy: { name: string | null } | null;
};

type Tab = "mine" | "shared" | "school";

/** Why the assign route refused, in words a teacher can act on. */
const ASSIGN_REFUSALS: Record<string, string> = {
  already_assigned: "This class already has this lesson.",
  class_not_in_school: "You do not teach that class.",
  lesson_not_approved: "This lesson must be approved before you can assign it.",
};
const ASSIGN_FAILED = "The lesson was not assigned. Please try again.";

export default function TeacherLessonsPage() {
  const [tab, setTab] = useState<Tab>("mine");
  const [myLessons, setMyLessons] = useState<MyLesson[]>([]);
  const [sharedLessons, setSharedLessons] = useState<SharedLesson[]>([]);
  const [schoolLessons, setSchoolLessons] = useState<SchoolLesson[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [assignModalContentId, setAssignModalContentId] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [again, setAgain] = useState(0);
  const [classes, setClasses] = useState<{ id: string; name: string; subject: string }[] | null>(null);

  // Each opening or closing gets a new number, so a late answer cannot act on a window it does not belong to.
  const assignWindow = useRef(0);

  const openAssign = (contentId: string | null) => { assignWindow.current++; setAssigning(false); setAssignError(null); setAssignModalContentId(contentId); if (contentId && !classes) void loadClasses(); };

  /** The teacher's own classes, so nobody has to know the ID of a class. */
  async function loadClasses() {
    const list = await fetch("/api/teacher/gradebook", { cache: "no-store" }).then(async (r) => (r.ok ? (await r.json()).classes : null)).catch(() => null);
    if (Array.isArray(list)) setClasses(list); else setAssignError("Your classes could not be loaded. Close this window and try again.");
  }

  async function assignLesson(contentId: string, classId: string, day: string) {
    const mine = assignWindow.current;
    const stillOpen = () => assignWindow.current === mine;
    setAssigning(true);
    setAssignError(null);
    try {
      const response = await fetch(`/api/teacher/lessons/${contentId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Midnight UTC of the picked day. Liberia is on UTC, so the day is right whatever zone the device is set to.
        body: JSON.stringify({ classId, scheduledFor: day ? `${day}T00:00:00.000Z` : undefined }),
      });
      const data = await response.json().catch(() => null);
      if (!stillOpen()) return;
      if (response.ok) return openAssign(null);
      setAssignError(ASSIGN_REFUSALS[data?.error] ?? ASSIGN_FAILED);
    } catch {
      if (stillOpen()) setAssignError(ASSIGN_FAILED);
    } finally {
      if (stillOpen()) setAssigning(false);
    }
  }

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    fetch(`/api/teacher/lessons/${tab === "school" ? "school-wide" : tab}`)
      .then(async (r) => { if (!r.ok) throw new Error("lessons"); return r.json(); })
      .then((data) => {
        if (!current) return;
        const lessons = data.lessons ?? [];
        if (tab === "mine") setMyLessons(lessons); else if (tab === "school") setSchoolLessons(lessons); else setSharedLessons(lessons);
      })
      .catch(() => { if (current) setError("The lessons could not be loaded."); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [tab, again]);

  const about = (lesson: { grade: number; subject: string }, ...more: (string | false)[]) => [`Grade ${lesson.grade}`, subjectLabel(lesson.subject), ...more].filter(Boolean).join(" · ");
  const state = (status: string, review?: string | null) =>
    review === "PENDING" ? "Waiting for review" : review === "REJECTED" ? "Sent back" : status === "approved" || review === "APPROVED" ? "Approved" : status.charAt(0).toUpperCase() + status.slice(1).toLowerCase().replace(/_/g, " ");
  const rows = tab === "mine" ? myLessons.length : tab === "shared" ? sharedLessons.length : schoolLessons.length;

  return (
    <div className="home" aria-busy={loading}>
      <header className="home-top"><h1>My Lessons</h1><InteractiveButton primary href="/teacher/lessons/create">Create lesson</InteractiveButton></header>

      <div className="staff-tools" role="group" aria-label="Which lessons">
        {([["mine", "My lessons"], ["shared", "Shared with me"], ["school", "School lessons"]] as const).map(([id, label]) => <InteractiveButton key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</InteractiveButton>)}
      </div>

      {error ? <div className="home-unsent" data-problem role="alert"><p>{error}</p><InteractiveButton onClick={() => setAgain((n) => n + 1)}>Try again</InteractiveButton></div>
        : loading ? <section className="home-panel" role="status"><p>Loading lessons…</p></section>
        : <section className="home-panel" aria-label="Lessons">
          {rows === 0 ? <p>{tab === "mine" ? "No lessons yet. Create your first lesson." : tab === "shared" ? "No lessons shared with you yet." : "No school-wide lessons available yet."}</p>
            : <ul className="staff-list">
              {tab === "mine" && myLessons.map((l) => <li key={l.id} className="home-row staff-row">
                <span><b>{l.title ?? "Untitled"}</b><small>{about(l)}</small></span>
                <span className="staff-tag">{state(l.status, l.editReviewStatus)}</span>
                <div className="staff-buttons">
                  <InteractiveButton href={`/teacher/lessons/${l.id}/edit`} aria-label={`Edit ${l.title ?? "the lesson"}`}>Edit</InteractiveButton>
                  <InteractiveButton href={`/teacher/lessons/${l.id}/share`} aria-label={`Share ${l.title ?? "the lesson"}`}>Share</InteractiveButton>
                  {l.editReviewStatus === "APPROVED" && <InteractiveButton onClick={() => openAssign(l.contentId)}>Assign</InteractiveButton>}
                </div>
              </li>)}
              {tab === "shared" && sharedLessons.map((l) => <li key={l.shareId} className="home-row staff-row"><span><b>{l.title ?? "Untitled"}</b><small>{about(l, `Shared by ${l.sharedByName ?? "a colleague"}`)}</small></span><span className="staff-tag">{state(l.status)}</span><small>Read-only</small></li>)}
              {tab === "school" && schoolLessons.map((l) => <li key={l.id} className="home-row staff-row"><span><b>{l.title ?? "Untitled"}</b><small>{about(l, l.editedBy?.name ? `By ${l.editedBy.name}` : false, l.lessonVersion > 1 && `Version ${l.lessonVersion}`)}</small></span><small>Read-only</small></li>)}
            </ul>}
        </section>}

      {assignModalContentId && (
        <div className="staff-window" role="dialog" aria-modal="true" aria-labelledby="assign-heading" onKeyDown={(e) => { if (e.key === "Escape") openAssign(null); }}>
          <section className="home-panel">
            <h2 id="assign-heading">Assign lesson to class</h2>
            <form
              className="staff-form"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                void assignLesson(assignModalContentId, String(fd.get("classId") ?? ""), String(fd.get("scheduledFor") ?? ""));
              }}
            >
              <label className="staff-field">Class
                <select name="classId" required autoFocus defaultValue="">
                  <option value="">{classes === null ? "Loading your classes…" : "Select a class…"}</option>
                  {classes?.map((item) => <option key={item.id} value={item.id}>{item.name} · {subjectLabel(item.subject)}</option>)}
                </select>
              </label>
              {classes?.length === 0 && <p>No class is set for you yet. Ask your administrator.</p>}
              <label className="staff-field">Scheduled for (optional)<input name="scheduledFor" type="date" /></label>
              {assignError && <div className="home-unsent" data-problem role="alert"><p>{assignError}</p></div>}
              <div className="staff-buttons"><InteractiveButton primary type="submit" disabled={assigning}>Assign</InteractiveButton><InteractiveButton onClick={() => openAssign(null)}>Cancel</InteractiveButton></div>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
