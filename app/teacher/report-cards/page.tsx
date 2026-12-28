"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type ClassOption = { id: string; name: string; subject: string };
type Term = { id: string; name: string; yearLabel?: string };
type AcademicYear = { id: string; yearLabel: string; terms: Term[] };
type StudentRow = {
  id: string;
  name: string;
  reportCard: {
    id: string;
    status: string;
    generatedAt: string;
    teacherComment: string | null;
  } | null;
};
type PageData = { classes: ClassOption[]; academicYears: AcademicYear[]; students?: StudentRow[] };

export default function TeacherReportCardsPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [classId, setClassId] = useState("");
  const [termId, setTermId] = useState("");
  const [commentDraft, setCommentDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState<{ cardId: string; words: string; problem: boolean } | null>(null);

  // Only the newest answer is shown: an older one that arrives late would put another list on the page.
  const asked = useRef(0);
  const fetchData = useCallback(async (cid: string, tid: string) => {
    const mine = ++asked.current;
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/admin/report-cards${cid && tid ? `?classId=${cid}&termId=${tid}` : ""}`, { cache: "no-store" });
      if (!res.ok) throw new Error("report cards");
      const json = await res.json();
      if (mine === asked.current) setData(json);
    } catch {
      if (mine === asked.current) setFailed(true);
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, []);

  useEffect(() => { void fetchData("", ""); }, [fetchData]);

  function handleClassChange(e: React.ChangeEvent<HTMLSelectElement>) {
    asked.current++;
    setLoading(false);
    setFailed(false);
    setClassId(e.target.value);
    setTermId("");
    setData((d) => (d ? { classes: d.classes, academicYears: d.academicYears } : null));
  }

  function chooseTerm(tid: string) {
    setTermId(tid);
    // Never leave one term's cards under another term's name while the new ones load.
    setData((d) => (d ? { classes: d.classes, academicYears: d.academicYears } : null));
    void fetchData(classId, tid);
  }

  async function saveComment(cardId: string) {
    setSaving(cardId);
    setSaid(null);
    try {
      const res = await fetch(`/api/report-cards/${cardId}/comment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ teacherComment: commentDraft[cardId] ?? "" }),
      });
      if (!res.ok) {
        const answer = await res.json().catch(() => null);
        setSaid({ cardId, words: answer?.error ?? "The comment was not saved. Please try again.", problem: true });
        return;
      }
      await fetchData(classId, termId);
      setSaid({ cardId, words: "Comment saved.", problem: false });
    } catch {
      setSaid({ cardId, words: "The comment may not be saved. Check your connection and try again.", problem: true });
    } finally {
      setSaving(null);
    }
  }

  const classes = data?.classes ?? [];
  const terms = (data?.academicYears ?? []).flatMap((y) =>
    y.terms.map((t) => ({ ...t, yearLabel: y.yearLabel }))
  );
  const students = data?.students ?? [];

  return (
    <div className="home" aria-busy={loading}>
      <header className="home-top"><div><h1>Report Cards</h1><p>Add your teacher comments. Grades and publishing are managed by the admin.</p></div></header>

      <div className="staff-tools">
        <label className="staff-field">Class
          <select value={classId} onChange={handleClassChange}>
            <option value="">Select a class…</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} · {subjectLabel(c.subject)}</option>)}
          </select>
        </label>
        <label className="staff-field">Term
          <select value={termId} disabled={!classId} onChange={(e) => { chooseTerm(e.target.value); }}>
            <option value="">Select a term…</option>
            {terms.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.yearLabel})</option>)}
          </select>
        </label>
      </div>

      {failed && <div className="home-unsent" data-problem role="alert"><p>The report cards could not be loaded.</p><InteractiveButton onClick={() => void fetchData(classId, termId)}>Try again</InteractiveButton></div>}

      {/* The cards stay on the page while a saved comment is read back, so nobody loses their place. */}
      {loading && students.length === 0 ? <section className="home-panel" role="status"><p>Loading report cards…</p></section>
        : !classId || !termId ? <section className="home-panel"><p>Select a class and term to view report cards.</p></section>
        : students.length === 0 ? !failed && <section className="home-panel"><p>No enrolled students found.</p></section>
        : <div className="staff-stack">{students.map((s) => {
          const card = s.reportCard;
          return <section key={s.id} className="home-panel" aria-label={s.name}>
            <div className="staff-top">
              <div><h2>{s.name}</h2><small>{card ? `${card.status === "PUBLISHED" ? "Published" : "Draft"} · Generated ${new Date(card.generatedAt).toLocaleDateString("en-LR")}` : "Not generated yet"}</small></div>
              {card && <div className="staff-buttons">
                <a className="pdv2-action" href={`/api/reports/progress/${s.id}${termId ? `?termId=${termId}` : ""}`} download>PDF Report</a>
                <a className="pdv2-action" href={`/student/report-cards/${card.id}/print`} target="_blank" rel="noreferrer">Preview</a>
              </div>}
            </div>
            {card && (card.status === "PUBLISHED"
              // A published card is an official record: the server refuses an edit, so no box is offered.
              ? <div><b>Teacher Comment</b><p>{card.teacherComment || "No comment."}</p></div>
              : <form className="staff-form" onSubmit={(e) => { e.preventDefault(); void saveComment(card.id); }}>
                <label className="staff-field">Teacher Comment
                  <textarea rows={3} value={commentDraft[card.id] ?? card.teacherComment ?? ""} onChange={(e) => setCommentDraft((d) => ({ ...d, [card.id]: e.target.value }))} placeholder="Add your comment for this student…" />
                </label>
                {said?.cardId === card.id && (said.problem ? <div className="home-unsent" data-problem role="alert"><p>{said.words}</p></div> : <p role="status"><b>{said.words}</b></p>)}
                <div className="staff-buttons"><InteractiveButton primary type="submit" disabled={saving === card.id}>{saving === card.id ? "Saving…" : "Save Comment"}</InteractiveButton></div>
              </form>)}
          </section>;
        })}</div>}
    </div>
  );
}
