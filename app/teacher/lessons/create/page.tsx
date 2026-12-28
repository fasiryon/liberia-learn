"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ObjectiveFields } from "@/components/staff/ObjectiveFields";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { LessonEditor } from "@/components/editor/LessonEditor";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

const SUBJECTS = [
  "MATH", "SCIENCE", "LITERACY", "SOCIAL_STUDIES",
  "ENGLISH", "CS", "ENGINEERING_FOUNDATIONS", "CIVICS",
] as const;
const GRADES = Array.from({ length: 12 }, (_, i) => i + 1);
type Tab = "scratch" | "fork";

export default function LessonCreatePage() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("scratch");
  const [form, setForm] = useState({ title: "", subject: "MATH" as string, grade: 1 });
  const [objectives, setObjectives] = useState<string[]>([""]);
  const [bodyHtml, setBodyHtml] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState(false);
  const [forkQuery, setForkQuery] = useState("");
  const [forkResults, setForkResults] = useState<{ id: string; contentId: string; title: string; grade: number; subject: string }[] | null>(null);
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [classId, setClassId] = useState("");
  const hasBody = Boolean(bodyHtml.trim()) && bodyHtml !== "<p></p>";
  const unsaved = !created && (hasBody || Boolean(form.title.trim()) || objectives.some((o) => o.trim()));

  useEffect(() => {
    fetch("/api/teacher/dashboard")
      .then((r) => r.json())
      .then((data) => setClasses(data.classes ?? []))
      .catch(() => null);
  }, []);

  // Nothing here is saved until the teacher creates the lesson, so leaving with writing asks first.
  useEffect(() => {
    if (!unsaved) return;
    function handleUnload(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ""; }
    window.addEventListener("beforeunload", handleUnload);
    return () => window.removeEventListener("beforeunload", handleUnload);
  }, [unsaved]);

  async function searchForkable() {
    if (!forkQuery.trim()) return;
    setError(null);
    try {
      const r = await fetch(`/api/teacher/lessons/forkable?q=${encodeURIComponent(forkQuery)}`);
      if (!r.ok) throw new Error();
      setForkResults((await r.json()).lessons ?? []);
    } catch { setForkResults(null); setError("The search did not work. Please try again."); }
  }

  async function selectFork(contentId: string) {
    setError(null);
    try {
      const r = await fetch(`/api/teacher/lessons/${contentId}/fork`, { method: "POST" });
      if (!r.ok) throw new Error();
      router.push(`/teacher/lessons/${(await r.json()).id}/edit`);
    } catch { setError("The copy could not be made. Please try again."); }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hasBody) { setError("Lesson body is required."); return; }
    setSaving(true); setError(null);
    try {
      const res = await fetch("/api/teacher/lessons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId: classId || (classes[0]?.id ?? ""),
          title: form.title.trim(),
          content: bodyHtml,
          assessmentQuestions: ["Review question 1"],
          estimatedMinutes: 45,
          status: "draft",
          source: "TEACHER",
          subject: form.subject,
          grade: form.grade,
          learningObjectives: objectives.filter(Boolean),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to create lesson");
      setCreated(true);
      router.push("/teacher/lessons");
    } catch (err: any) { setError(err.message); } finally { setSaving(false); }
  }

  return (
    <div className="home">
      <header className="home-top"><div><h1>Write a lesson</h1></div></header>
      <div className="staff-tools" role="group" aria-label="How to start">
        {(["scratch", "fork"] as Tab[]).map((t) => (
          <InteractiveButton key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>{t === "scratch" ? "From scratch" : "Copy a lesson"}</InteractiveButton>
        ))}
      </div>
      {error && <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>}

      {tab === "fork" ? (
        <section className="home-panel staff-narrow">
          <p>Search approved AI-generated lessons to use as a starting point. You get your own copy to change.</p>
          <form className="staff-line staff-field" role="search" onSubmit={(e) => { e.preventDefault(); void searchForkable(); }}>
            <input value={forkQuery} onChange={(e) => setForkQuery(e.target.value)} placeholder="Search by title…" aria-label="Lesson title" />
            <InteractiveButton primary type="submit">Search</InteractiveButton>
          </form>
          <ul className="staff-list">{(forkResults ?? []).map((l) => <li key={l.contentId} className="home-row staff-row">
            <span><b>{l.title}</b><small>Grade {l.grade} · {subjectLabel(l.subject)}</small></span>
            <InteractiveButton onClick={() => selectFork(l.contentId)} aria-label={`Make my own copy of ${l.title}`}>Make my own copy</InteractiveButton>
          </li>)}</ul>
          {forkResults?.length === 0 && <p role="status">No lessons found. Try a different search term.</p>}
        </section>
      ) : (
        <form onSubmit={handleSubmit} className="home-panel staff-narrow">
          <div className="staff-form">
            <label className="staff-field">Title<input required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="e.g. Introduction to Fractions" /></label>
            <label className="staff-field">Subject
              <select value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}>
                {SUBJECTS.map((s) => <option key={s} value={s}>{subjectLabel(s)}</option>)}
              </select>
            </label>
            <label className="staff-field">Grade
              <select value={form.grade} onChange={(e) => setForm((f) => ({ ...f, grade: Number(e.target.value) }))}>
                {GRADES.map((g) => <option key={g} value={g}>Grade {g}</option>)}
              </select>
            </label>
            {classes.length > 0 && <label className="staff-field">Class
              <select value={classId || classes[0].id} onChange={(e) => setClassId(e.target.value)}>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>}
            <ObjectiveFields value={objectives} onChange={setObjectives} />
            <div className="staff-field"><span>Lesson</span><LessonEditor onChange={setBodyHtml} /></div>
            <div className="staff-buttons">
              <InteractiveButton primary type="submit" disabled={saving || !form.title.trim()}>{saving ? "Saving…" : "Create Lesson"}</InteractiveButton>
              <InteractiveButton href="/teacher/lessons">Cancel</InteractiveButton>
            </div>
            <small>Your lesson is saved when you choose Create Lesson.</small>
          </div>
        </form>
      )}
    </div>
  );
}
