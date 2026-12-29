"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { LessonEditor } from "@/components/editor/LessonEditor";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type TeacherClass = { id: string; name: string; subject: string };
type TeacherLesson = { id: string; contentId: string; title: string | null };

export default function CustomAssignmentCreatePage() {
  const router = useRouter();
  const [classes, setClasses] = useState<TeacherClass[]>([]);
  const [lessons, setLessons] = useState<TeacherLesson[]>([]);
  const [form, setForm] = useState({
    classId: "",
    title: "",
    dueAt: "",
    points: 100,
    contentId: "",
  });
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/teacher/dashboard")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((data) => setClasses(data.classes ?? []))
      .catch(() => setError("Your classes could not be loaded. Refresh the page to try again."));

    fetch("/api/teacher/lessons/mine")
      .then((r) => r.json())
      .then((data) =>
        setLessons(
          (data.lessons ?? []).filter(
            (l: any) => l.status === "approved" || l.editReviewStatus === "APPROVED"
          )
        )
      )
      .catch(() => null);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.classId) { setError("Please select a class."); return; }
    if (!form.title.trim()) { setError("Title is required."); return; }
    setSaving(true);
    setError(null);
    try {
      const body: Record<string, unknown> = {
        classId: form.classId,
        title: form.title.trim(),
        description: instructions || "",
        points: form.points,
        generationMethod: "manual",
        ...(form.dueAt ? { dueAt: form.dueAt } : {}),
        ...(form.contentId ? { contentId: form.contentId } : {}),
      };
      const res = await fetch("/api/teacher/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create assignment");
      router.push("/teacher/assignments");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="home">
      <header className="home-top"><div><h1>Write your own assignment</h1><p>Your students can see it as soon as you create it.</p></div></header>
      <form onSubmit={handleSubmit} className="home-panel staff-narrow">
        <div className="staff-form">
          <label className="staff-field">Class
            <select required value={form.classId} onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}>
              <option value="">Select class</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="staff-field">Title<input required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="e.g. Chapter 4 Review" /></label>
          <div className="staff-field"><span>Instructions</span><LessonEditor onChange={setInstructions} placeholder="Write assignment instructions here..." /></div>
          <label className="staff-field staff-mark">Points<input type="number" min={1} max={1000} value={form.points} onChange={(e) => setForm((f) => ({ ...f, points: Number(e.target.value) }))} /></label>
          <label className="staff-field">Due date<input type="date" value={form.dueAt} onChange={(e) => setForm((f) => ({ ...f, dueAt: e.target.value }))} /></label>
          {lessons.length > 0 && <label className="staff-field">Attach to lesson (optional)
            <select value={form.contentId} onChange={(e) => setForm((f) => ({ ...f, contentId: e.target.value }))}>
              <option value="">No lesson</option>
              {lessons.map((l) => <option key={l.contentId} value={l.contentId}>{l.title ?? l.contentId}</option>)}
            </select>
          </label>}
          {error && <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>}
          <div className="staff-buttons">
            <InteractiveButton primary type="submit" disabled={saving || !form.title.trim() || !form.classId}>{saving ? "Creating..." : "Create Assignment"}</InteractiveButton>
            <InteractiveButton href="/teacher/assignments">Cancel</InteractiveButton>
          </div>
        </div>
      </form>
    </div>
  );
}
