// components/GradeSubmissionForm.tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { markRefusalMessage } from "@/lib/gam/markMessages";
import "@/components/staff/StaffPages.css";

type Props = {
  submissionId: string;
  initialScore: number | null;
  initialNotes: string | null;
  /** The submission's official revision (latest official-mark audit id; null before the first official mark). */
  initialRevision: string | null;
  /** The hand-in time of the answers shown beside this form. */
  seenWork: string;
};

export function GradeSubmissionForm({
  submissionId,
  initialScore,
  initialNotes,
  initialRevision,
  seenWork,
}: Props) {
  const router = useRouter();
  const [score, setScore] = useState(
    initialScore !== null ? String(initialScore) : ""
  );
  const [notes, setNotes] = useState(initialNotes || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const numericScore = Number(score);
    if (Number.isNaN(numericScore) || numericScore < 0 || numericScore > 100) {
      setError("Score must be a number between 0 and 100.");
      setSaving(false);
      return;
    }

    try {
      const res = await fetch("/api/homework/grade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submissionId,
          teacherScore: numericScore,
          teacherNotes: notes.trim() || null,
          // The mark this form was loaded with; the server refuses the write if it has changed since (409).
          expectedTeacherScore: initialScore,
          expectedRevision: initialRevision,
          seenWork,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(markRefusalMessage(data, "Failed to save grade"));
      }

      router.refresh();
    } catch (err: any) {
      setError(err.message || "Failed to save grade");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="staff-form">
      <label className="staff-field staff-mark">Score (%)
        <input type="number" min={0} max={100} value={score} onChange={(e) => setScore(e.target.value)} required />
      </label>
      <label className="staff-field">Teacher notes (optional)
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Short feedback for the student..." />
      </label>
      {error && <div role="alert" className="home-unsent" data-problem><p>{error}</p></div>}
      <div className="staff-buttons"><InteractiveButton primary type="submit" disabled={saving}>{saving ? "Saving..." : initialScore !== null ? "Update grade" : "Save grade"}</InteractiveButton></div>
    </form>
  );
}
