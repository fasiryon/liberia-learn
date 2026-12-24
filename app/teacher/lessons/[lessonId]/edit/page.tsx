"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { LessonEditor } from "@/components/editor/LessonEditor";
import { VersionHistory } from "@/components/editor/VersionHistory";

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
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--ll-bg)] px-4 py-8 text-[var(--ll-text)]">
        <p className="text-sm text-[var(--ll-text-muted)]">Loading lesson...</p>
      </div>
    );
  }

  if (lesson && lesson.canEdit === false) {
    return (
      <main className="min-h-screen bg-[var(--ll-bg)] px-4 py-8 text-[var(--ll-text)]">
        <div className="mx-auto max-w-5xl space-y-5">
          <Link href="/teacher/lessons" className="text-sm text-[var(--ll-yellow)]">Back to my lessons</Link>
          <h1 className="text-2xl font-bold">{lesson.title ?? "Lesson"}</h1>
          <p className="text-sm">Other classes use this lesson, so you cannot change it here. Make your own copy and edit that instead.</p>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <button type="button" onClick={makeCopy} disabled={saving}
            className="rounded-xl bg-[var(--ll-yellow-soft)] px-4 py-2 text-sm font-semibold text-[var(--ll-text-faint)] disabled:opacity-50">
            {saving ? "Making a copy…" : "Make my own copy"}
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] px-4 py-8 text-[var(--ll-text)]">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link href="/teacher/lessons" className="text-sm text-[var(--ll-yellow)]">
              Back to my lessons
            </Link>
            <h1 className="mt-2 text-2xl font-bold">Edit Lesson</h1>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => save()}
              disabled={saving || submitting}
              className="rounded-xl border border-[var(--ll-border)] px-4 py-2 text-sm disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save Draft"}
            </button>
            {lesson?.editReviewStatus === "APPROVED" ? (
              <button
                type="button"
                onClick={makeCopy}
                disabled={saving}
                className="rounded-xl bg-[var(--ll-yellow-soft)] px-4 py-2 text-sm font-semibold text-[var(--ll-text-faint)] disabled:opacity-50"
              >
                Create v{(lesson.lessonVersion ?? 1) + 1}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => save("PENDING")}
                disabled={saving || submitting}
                className="rounded-xl bg-[var(--ll-yellow-soft)] px-4 py-2 text-sm font-semibold text-[var(--ll-text-faint)] disabled:opacity-50"
              >
                {submitting ? "Submitting…" : "Submit for Review"}
              </button>
            )}
            <button
              type="button"
              disabled={regenAudio || !lesson}
              onClick={async () => {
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
              }}
              className="rounded-xl border border-[var(--ll-border)] px-4 py-2 text-sm disabled:opacity-50"
            >
              {regenAudio ? "Generating…" : "Regenerate Audio"}
            </button>
          </div>
        </div>

        {toast && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-sm text-emerald-300">
            {toast}
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm text-red-300">
            {error}
          </div>
        )}

        <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-5 space-y-4">
          <div>
            <label className="block text-xs text-[var(--ll-text-muted)]">Title</label>
            <input
              value={title}
              onChange={(e) => { setTitle(e.target.value); setDirty(true); }}
              className="mt-1 w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs text-[var(--ll-text-muted)]">Learning objectives (max 8)</label>
            <div className="mt-1 space-y-2">
              {objectives.map((obj, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    value={obj}
                    onChange={(e) => {
                      setObjectives((prev) => prev.map((o, j) => j === i ? e.target.value : o));
                      setDirty(true);
                    }}
                    placeholder={`Objective ${i + 1}`}
                    className="flex-1 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm"
                  />
                  {objectives.length > 1 && (
                    <button
                      type="button"
                      onClick={() => { setObjectives((prev) => prev.filter((_, j) => j !== i)); setDirty(true); }}
                      className="text-xs text-red-400 hover:text-red-300"
                    >Remove</button>
                  )}
                </div>
              ))}
              {objectives.length < 8 && (
                <button
                  type="button"
                  onClick={() => { setObjectives((prev) => [...prev, ""]); setDirty(true); }}
                  className="text-xs text-[var(--ll-yellow)]"
                >+ Add objective</button>
              )}
              {objectives.length === 0 && (
                <button
                  type="button"
                  onClick={() => { setObjectives([""]); setDirty(true); }}
                  className="text-xs text-[var(--ll-yellow)]"
                >+ Add objective</button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs text-[var(--ll-text-muted)]">Lesson content</label>
            <div className="mt-1">
              <LessonEditor
                key={lesson?.id}
                initialContent={bodyHtml}
                onChange={handleBodyChange}
              />
            </div>
          </div>
        </div>

        {lesson && (
          <VersionHistory lessonId={lessonId} onRestore={handleRestore} />
        )}
      </div>
    </main>
  );
}
