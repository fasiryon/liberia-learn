"use client";

import { useEffect, useState, useCallback } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type Project = {
  id: string;
  title: string;
  description: string | null;
  skills: string[] | null;
  fileUrls: string[] | null;
  status: "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";
  teacherFeedback: string | null;
  submittedAt: string | null;
};

const STATUS = { DRAFT: "Draft", SUBMITTED: "Waiting for your teacher", APPROVED: "Approved. It is in your portfolio.", REJECTED: "Your teacher asked for changes" } as const;

export default function StudentCapstonePage() {
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/student/capstone", { cache: "no-store" });
      if (res.status === 403) { setForbidden(true); return; }
      if (res.ok) {
        const data: Project[] = await res.json();
        const latest = data[0] ?? null;
        setProject(latest);
        if (latest) {
          setTitle(latest.title);
          setDescription(latest.description ?? "");
          setSkills((latest.skills ?? []).join(", "));
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      if (!project) {
        const res = await fetch("/api/student/capstone", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, description, skills: skills.split(",").map((s) => s.trim()).filter(Boolean) }),
        });
        if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
        await load();
        setSuccess("Project created");
      } else {
        const res = await fetch(`/api/student/capstone/${project.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, description, skills: skills.split(",").map((s) => s.trim()).filter(Boolean) }),
        });
        if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
        await load();
        setSuccess("Draft saved");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit() {
    if (!project) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/student/capstone/${project.id}/submit`, { method: "POST" });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      await load();
      setSuccess("Submitted for review!");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevise() {
    if (!project) return;
    const res = await fetch(`/api/student/capstone/${project.id}/revise`, { method: "POST" });
    if (res.ok) await load();
  }

  const draft = !project || project.status === "DRAFT";
  return (
    <main className="home pages-narrow" aria-labelledby="project-heading">
      <header className="home-top"><h1 id="project-heading">My Capstone Project</h1></header>
      <div className="pages-stack">
        {error && <p className="home-panel home-late" role="alert">{error}</p>}
        {success && <p className="home-panel" role="status">{success}</p>}
        {loading ? <p className="home-panel" role="status">Loading your project…</p>
          : forbidden ? <p className="home-panel">Capstone projects are available for Grade 10 and above.</p>
          : draft ? <section className="home-panel msg-form" aria-labelledby="project-draft">
            <h2 id="project-draft">{project ? "Draft" : "Start your project"}</h2>
            {!project && <p>Your project shows what you have learned. Choose a topic, describe your work, and send it to a teacher.</p>}
            <label>Project title<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label>What is it about?<textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={5} /></label>
            <label>Skills you use, with commas between them<input value={skills} onChange={(e) => setSkills(e.target.value)} /></label>
            <div className="pages-links">
              {project && <InteractiveButton primary onClick={handleSubmit} disabled={submitting || !title.trim()}>{submitting ? "Sending…" : "Send to my teacher"}</InteractiveButton>}
              <InteractiveButton primary={!project} onClick={handleSave} disabled={saving || (!project && !title.trim())}>{saving ? "Saving…" : "Save draft"}</InteractiveButton>
            </div></section>
          : <section className="home-panel" aria-labelledby="project-sent">
            <h2 id="project-sent">{project.title}</h2>
            <p><b>{STATUS[project.status]}</b></p>
            {project.description && <p>{project.description}</p>}
            {project.status === "SUBMITTED" && project.submittedAt && <small>Sent {new Date(project.submittedAt).toLocaleDateString("en-LR", { year: "numeric", month: "long", day: "numeric" })}</small>}
            {project.status !== "SUBMITTED" && project.teacherFeedback && <div className="pages-note"><h3>What your teacher said</h3><p>{project.teacherFeedback}</p></div>}
            {project.status === "REJECTED" && <InteractiveButton primary onClick={handleRevise}>Change it and send it again</InteractiveButton>}
          </section>}
      </div>
    </main>
  );
}
