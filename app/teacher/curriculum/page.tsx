"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { teacherWelcomeStorageKey } from "@/app/teacher/TeacherWelcomeGate";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type CurriculumItem = {
  id: string;
  contentId: string;
  grade: number;
  subject: string;
  contentType: string;
  status: string;
  payload: any;
  createdAt: string;
};

function stateOf(status: string, payloadStatus?: string) {
  const s = (payloadStatus || status).toLowerCase();
  if (s === "published" || s === "approved") return "Approved";
  if (s === "pending_approval") return "Waiting for review";
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, " ");
}

export default function TeacherCurriculumPage() {
  const router = useRouter();

  const [items, setItems] = useState<CurriculumItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [approving, setApproving] = useState<string | null>(null);

  async function loadItems() {
    setLoadingItems(true);
    setProblem(null);
    try {
      const res = await fetch("/api/curriculum?limit=20", { cache: "no-store" });
      if (res.status === 401) { router.push("/login"); return; }
      if (!res.ok) throw new Error();
      const data = await res.json();
      setItems(data.items ?? []);
    } catch {
      setProblem("The lessons could not load. Check the connection and try again.");
    } finally {
      setLoadingItems(false);
    }
  }

  useEffect(() => { loadItems(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("teacher_has_viewed_lesson", "true");
    window.localStorage.setItem(teacherWelcomeStorageKey, "true");
  }, []);

  async function handleApprove(contentId: string) {
    setApproving(contentId);
    try {
      const res = await fetch("/api/admin/curriculum/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error || "The lesson was not approved. Try again.");
      }
      await loadItems();
    } catch (err: any) {
      setProblem(err instanceof TypeError ? "The lesson was not approved. Check the connection and try again." : err.message);
    } finally {
      setApproving(null);
    }
  }

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>Shared lessons</h1><p>Lessons are made by the LiberiaLearn team and shared by every school. Open one to read it.</p></div>
        <InteractiveButton onClick={loadItems} disabled={loadingItems}>Load again</InteractiveButton>
      </header>
      {problem && <div className="home-unsent" data-problem role="alert"><p>{problem}</p></div>}
      {loadingItems ? <p role="status">Loading…</p> : items.length === 0 ? !problem && <section className="home-panel"><p>There are no shared lessons for your grade yet. Ask your school administrator.</p></section>
        : <ul className="staff-stack">{items.map((item) => {
          const labs = item.payload?.labs ?? [], title = item.payload?.title ?? item.contentId;
          const isPending = item.status === "pending_approval" || item.payload?.approvalStatus === "PENDING_APPROVAL";
          return <li key={item.id} className="home-panel">
            <div className="staff-top"><div><h2>{title}</h2><p>Grade {item.grade} · {subjectLabel(item.subject)}</p></div><span className="staff-tag">{stateOf(item.status, item.payload?.approvalStatus)}</span></div>
            <div className="staff-buttons">
              <InteractiveButton primary href={`/teacher/lesson/${item.contentId}`} aria-label={`Open ${title}`}>Open</InteractiveButton>
              <InteractiveButton href={`/teacher/assignments/new?contentId=${encodeURIComponent(item.contentId)}&title=${encodeURIComponent(`${item.payload?.title ?? item.contentId} Assignment`)}&description=${encodeURIComponent(`Complete the follow-up work for ${item.payload?.title ?? item.contentId}.`)}`} aria-label={`Give ${title} to a class`}>Give to a class</InteractiveButton>
              {isPending && <InteractiveButton onClick={() => handleApprove(item.contentId)} disabled={approving === item.contentId}>{approving === item.contentId ? "Working…" : "Approve"}</InteractiveButton>}
            </div>
            {labs.length > 0 && <details className="staff-more"><summary>{labs.length === 1 ? "1 practical activity" : `${labs.length} practical activities`}</summary>
              {labs.map((lab: any, i: number) => <div key={lab.id ?? i} className="staff-item">
                <h3>{lab.title}</h3>
                {lab.objective && <p><b>Goal:</b> {lab.objective}</p>}
                {lab.materials?.length > 0 && <p><b>You need:</b> {lab.materials.join(", ")}</p>}
                {lab.steps?.length > 0 && <ol className="staff-questions">{lab.steps.map((s: string, j: number) => <li key={j}>{s}</li>)}</ol>}
                {lab.assessment && <p><b>How to check it:</b> {lab.assessment}</p>}
                {lab.safetyNotes && <p><b>Stay safe:</b> {lab.safetyNotes}</p>}
              </div>)}
            </details>}
          </li>;
        })}</ul>}
    </div>
  );
}
