"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type TeacherAssignmentCreateFormProps = {
  classes: Array<{
    id: string;
    name: string;
    subject: string;
  }>;
  initialValues: {
    classId: string;
    title: string;
    description: string;
    dueAt: string;
    points: string;
    contentId: string;
    scheduledWorkId: string;
    generationMethod: string;
    moeStandardCodes: string;
  };
};

export default function TeacherAssignmentCreateForm({
  classes,
  initialValues,
}: TeacherAssignmentCreateFormProps) {
  const router = useRouter();
  const [classId, setClassId] = useState(initialValues.classId);
  const [title, setTitle] = useState(initialValues.title);
  const [description, setDescription] = useState(initialValues.description);
  const [dueAt, setDueAt] = useState(initialValues.dueAt);
  const [points, setPoints] = useState(initialValues.points);
  const [contentId, setContentId] = useState(initialValues.contentId);
  const [scheduledWorkId, setScheduledWorkId] = useState(initialValues.scheduledWorkId);
  const [generationMethod, setGenerationMethod] = useState(initialValues.generationMethod);
  const [moeStandardCodes, setMoeStandardCodes] = useState(initialValues.moeStandardCodes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);

    try {
      const response = await fetch("/api/teacher/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId,
          title,
          description,
          dueAt: dueAt || undefined,
          points: Number(points),
          contentId: contentId || undefined,
          scheduledWorkId: scheduledWorkId || undefined,
          generationMethod,
          moeStandardCodes: moeStandardCodes
            .split(",")
            .map((code) => code.trim())
            .filter(Boolean),
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(payload?.error ?? "Failed to create assignment.");
      }

      router.push(`/teacher/assignments?created=1&assignmentId=${payload.assignment.id}`);
      router.refresh();
    } catch (submitError: any) {
      setError(submitError?.message ?? "Failed to create assignment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="home-panel staff-narrow" onSubmit={handleSubmit}>
      <div className="staff-form">
        <label className="staff-field">Class
          <select value={classId} onChange={(event) => setClassId(event.target.value)} required>
            {classes.map((cls) => <option key={cls.id} value={cls.id}>{cls.name} · {subjectLabel(cls.subject)}</option>)}
          </select>
        </label>
        <label className="staff-field">Title<input type="text" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Fractions exit ticket" required /></label>
        <label className="staff-field">Instructions<textarea rows={5} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Explain the task, expected format, and any success criteria." /></label>
        <label className="staff-field staff-mark">Points<input type="number" min={1} max={1000} value={points} onChange={(event) => setPoints(event.target.value)} required /></label>
        <label className="staff-field">Due date<input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} /></label>
        <details className="staff-more"><summary>Link to a lesson (optional)</summary><div className="staff-form">
          <p>These are filled in for you when you start from a lesson. You can leave them empty.</p>
          <label className="staff-field">How it was made
            <select value={generationMethod} onChange={(event) => setGenerationMethod(event.target.value)}>
              <option value="manual">Manual</option><option value="ai_generated">AI generated</option><option value="suggested">Suggested</option>
            </select>
          </label>
          <label className="staff-field">Scheduled work ID<input type="text" value={scheduledWorkId} onChange={(event) => setScheduledWorkId(event.target.value)} /></label>
          <label className="staff-field">Curriculum content ID<input type="text" value={contentId} onChange={(event) => setContentId(event.target.value)} /></label>
          <label className="staff-field">MOE standard codes, with commas between them<input type="text" value={moeStandardCodes} onChange={(event) => setMoeStandardCodes(event.target.value)} /></label>
        </div></details>
        {error && <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>}
        <div className="staff-buttons"><InteractiveButton primary type="submit" disabled={saving}>{saving ? "Creating..." : "Create Assignment"}</InteractiveButton></div>
      </div>
    </form>
  );
}
