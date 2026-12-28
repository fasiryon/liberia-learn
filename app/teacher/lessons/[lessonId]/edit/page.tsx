"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { ObjectiveFields } from "@/components/staff/ObjectiveFields";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { LessonEditor } from "@/components/editor/LessonEditor";
import { VersionHistory } from "@/components/editor/VersionHistory";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type Lesson = {
  id: string;
  contentId: string;
  title: string | null;
  bodyHtml: string;
  editReviewStatus: string | null;
  canEdit?: boolean;
  lessonVersion?: number;
  learningObjectives?: string[];
};

export default function LessonEditPage() {
  const { lessonId } = useParams<{ lessonId: string }>();
  const router = useRouter();

  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [title, setTitle] = useState("");
  const [bodyHtml, setBodyHtml] = useState("");
  const [objectives, setObjectives] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [restored, setRestored] = useState(0);
  const [regenAudio, setRegenAudio] = useState(false);

  useEffect(() => {
    fetch(`/api/teacher/lessons/${lessonId}/detail`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) { setError(data.error); return; }
        setLesson(data);
        setTitle(data.title ?? "");
        setBodyHtml(data.bodyHtml ?? "");
        setObjectives(Array.isArray(data.learningObjectives) ? data.learningObjectives : []);
      })
      .catch(() => setError("Failed to load lesson"))
      .finally(() => setLoading(false));
  }, [lessonId]);

  useEffect(() => {
    function handleUnload(e: BeforeUnloadEvent) {
      if (dirty) { e.preventDefault(); e.returnValue = ""; }
    }
    window.addEventListener("beforeunload", handleUnload);
    return () => window.removeEventListener("beforeunload", handleUnload);
  }, [dirty]);

  const handleBodyChange = useCallback((html: string) => {
    setBodyHtml(html);
    setDirty(true);
  }, []);

  async function save(reviewStatus?: "PENDING") {
    if (reviewStatus) setSubmitting(true); else setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/lessons/${lessonId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          bodyHtml,
          learningObjectives: objectives.filter(Boolean),
          ...(reviewStatus ? { editReviewStatus: reviewStatus } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed");
      setDirty(false);
      setToast(reviewStatus ? "Submitted for review" : "Draft saved");
      setTimeout(() => setToast(null), 3000);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
      setSubmitting(false);
    }
  }

  async function makeCopy() {
    if (!lesson) return;
    setSaving(true);
    setError(null);
    try {
      const r = await fetch(`/api/teacher/lessons/${lesson.contentId}/fork`, { method: "POST" });
      const d = await r.json();
      if (r.ok) router.push(`/teacher/lessons/${d.id}/edit`);
      else setError(d.error === "can_only_fork_approved" ? "This lesson has not been approved yet, so it cannot be copied." : "The copy could not be made. Please try again.");
    } catch { setError("The copy could not be made. Please try again."); } finally { setSaving(false); }
  }

  function handleRestore(html: string) {
    setBodyHtml(html);
    setDirty(true);
    // The editor reads its text only when it starts, so a restored version starts it again.
    setRestored((n) => n + 1);
  }

  async function regenerateAudio() {
    if (!lesson) return;
    setRegenAudio(true);
    setError(null);
    try {
      const res = await fetch(`/api/teacher/lessons/${lesson.contentId}/regenerate-audio`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Audio generation failed");
      setToast("Audio generated successfully");
      setTimeout(() => setToast(null), 4000);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setRegenAudio(false);
    }
  }

  const problem = error && <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>;
  if (loading) return <div className="home" role="status"><section className="home-panel"><p>Loading lesson…</p></section></div>;
  // Without the lesson there is nothing safe to save, so no empty form is offered.
  if (!lesson) return <div className="home"><header className="home-top"><div><h1>Edit lesson</h1></div></header>{problem}<InteractiveButton href="/teacher/lessons">My lessons</InteractiveButton></div>;

  if (lesson.canEdit === false) {
    return (
      <div className="home">
        <header className="home-top"><div><h1>{lesson.title ?? "Lesson"}</h1></div></header>
        {problem}
        <section className="home-panel staff-narrow">
          <p>Other classes use this lesson, so you cannot change it here. Make your own copy and edit that instead.</p>
          <InteractiveButton primary onClick={makeCopy} disabled={saving}>{saving ? "Making a copy…" : "Make my own copy"}</InteractiveButton>
        </section>
      </div>
    );
  }

  return (
    <div className="home">
      <header className="home-top"><div><h1>Edit lesson</h1></div><InteractiveButton href={`/teacher/lessons/${lessonId}/share`}>Share</InteractiveButton></header>
      <div className="staff-stack staff-narrow">
        <section className="home-panel">
          <div className="staff-form">
            <label className="staff-field">Title<input value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true); }} /></label>
            <ObjectiveFields value={objectives} onChange={(next) => { setObjectives(next); setDirty(true); }} />
            <div className="staff-field"><span>Lesson</span><LessonEditor key={`${lesson.id}:${restored}`} initialContent={bodyHtml} onChange={handleBodyChange} /></div>
            {problem}
            {toast && <div className="home-unsent" role="status"><p>{toast}</p></div>}
            <div className="staff-buttons">
              <InteractiveButton primary onClick={() => save()} disabled={saving || submitting}>{saving ? "Saving..." : "Save Draft"}</InteractiveButton>
              {lesson.editReviewStatus === "APPROVED"
                ? <InteractiveButton onClick={makeCopy} disabled={saving}>Create version {(lesson.lessonVersion ?? 1) + 1}</InteractiveButton>
                : <InteractiveButton onClick={() => save("PENDING")} disabled={saving || submitting}>{submitting ? "Submitting…" : "Submit for Review"}</InteractiveButton>}
              <InteractiveButton onClick={regenerateAudio} disabled={regenAudio}>{regenAudio ? "Generating…" : "Regenerate Audio"}</InteractiveButton>
            </div>
          </div>
        </section>
        <VersionHistory lessonId={lessonId} onRestore={handleRestore} />
      </div>
    </div>
  );
}
