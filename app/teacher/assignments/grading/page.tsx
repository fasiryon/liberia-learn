"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { markProblem, typedMark } from "@/lib/assignments/marks";
import { markRefusalMessage } from "@/lib/gam/markMessages";
import type { MarkingRow } from "@/lib/teacher/marking";
import { LabRuns } from "@/components/teacher/LabRuns";
import "@/components/student/StudentHome.css";
import "@/components/staff/TeacherMarking.css";

type View = "to-mark" | "marked";
type Draft = { mark: string; comment: string };
const NOT_SAVED = "The mark was not saved. Your words are still here. Please try again.";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Africa/Monrovia" });
const pieces = (count: number) => `${count} ${count === 1 ? "piece" : "pieces"} of work`;
const outOf = (mark: number, points: number) => `${mark} out of ${points}`;
/** Homework is out of 100 and older marks may have a half. Assignments take whole marks up to their points. */
const problemWith = (row: MarkingRow, mark: number) => row.kind === "assignment" ? markProblem(mark, row.points) : mark >= 0 && mark <= 100 ? null : "Homework is marked out of 100. Give a mark from 0 to 100.";

async function post(url: string, body: object) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, body: await res.json().catch(() => null) };
}

export default function MarkingPage() {
  const [view, setView] = useState<View>("to-mark");
  const [held, setHeld] = useState<{ view: View; work: MarkingRow[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [classId, setClassId] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [said, setSaid] = useState<{ words: string; problem?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef<View>("to-mark"), heading = useRef<HTMLHeadingElement>(null), moveTo = useRef(false);

  const load = useCallback(async (which: View) => {
    asked.current = which;
    try {
      const res = await fetch(`/api/teacher/marking?view=${which}`, { cache: "no-store" });
      const data = res.ok ? await res.json() : null;
      if (!Array.isArray(data?.work)) throw new Error("unavailable");
      if (asked.current === which) { setHeld({ view: which, work: data.work, more: Boolean(data.more) }); setFailed(false); }
    } catch { if (asked.current === which) setFailed(true); }
  }, []);
  useEffect(() => { void load(view); }, [load, view]);

  const data = held?.view === view ? held : null;
  const classes = [...new Map((data?.work ?? []).map((row) => [row.classId, `${row.className} · ${subjectLabel(row.subject)}`]))];
  const chosenClass = classes.some(([id]) => id === classId) ? classId : "";
  const work = (data?.work ?? []).filter((row) => !chosenClass || row.classId === chosenClass);
  const open = work.find((row) => row.key === openKey) ?? work[0];
  // The mark box is empty until the teacher types, or chooses the suggestion.
  const draft = open && (drafts[open.key] ?? { mark: open.mark === null ? "" : String(open.mark), comment: open.comment });
  const write = (change: Partial<Draft>) => { if (open && draft) setDrafts((all) => ({ ...all, [open.key]: { ...draft, ...change } })); };
  const show = (key: string) => { moveTo.current = true; setSaid(null); setOpenKey(key); };
  useEffect(() => { if (moveTo.current) { moveTo.current = false; heading.current?.focus(); heading.current?.scrollIntoView?.({ block: "nearest" }); } });

  async function save() {
    if (!open || !draft || busy) return;
    const mark = typedMark(draft.mark), problem = Number.isNaN(mark) ? "Type a mark first." : problemWith(open, mark);
    if (problem) { setSaid({ words: problem, problem: true }); return; }
    setBusy(true); setSaid(null);
    try {
      const answer = open.kind === "assignment"
        ? await post(`/api/teacher/assignments/submissions/${encodeURIComponent(open.id)}/grade`, { grade: mark, feedback: draft.comment.trim(), expectedScore: open.saved.score, seenWork: open.seenWork })
        : await post("/api/homework/grade", { submissionId: open.id, teacherScore: mark, teacherNotes: draft.comment.trim() || null, expectedTeacherScore: open.saved.score, expectedRevision: open.saved.revision ?? null, seenWork: open.seenWork });
      if (!answer.ok) { setSaid({ words: markRefusalMessage(answer.body, NOT_SAVED), problem: true }); return; }
      const next = work[work.indexOf(open) + 1] ?? work[work.indexOf(open) - 1];
      setDrafts(({ [open.key]: _saved, ...rest }) => rest);
      setSaid({ words: `Saved: ${open.pupil}, ${outOf(mark, open.points)}.` });
      if (view === "marked") { await load("marked"); return; }
      setHeld((now) => now && { ...now, work: now.work.filter((row) => row.key !== open.key) });
      moveTo.current = Boolean(next); setOpenKey(next?.key ?? null);
    } catch { setSaid({ words: NOT_SAVED, problem: true }); } finally { setBusy(false); }
  }

  /** The suggestions of one assignment, saved only as they are listed here. */
  async function saveTogether(rows: MarkingRow[]) {
    setBusy(true); setSaid(null);
    try {
      const answer = await post("/api/teacher/assignments/bulk-approve", { assignmentId: rows[0].workId, marks: Object.fromEntries(rows.map((row) => [row.id, row.suggestion!.mark])), seenWork: Object.fromEntries(rows.map((row) => [row.id, row.seenWork])) });
      if (!answer.ok) { setSaid({ words: markRefusalMessage(answer.body, "The marks were not saved. Please try again."), problem: true }); return; }
      const left = rows.length - answer.body.approved;
      setSaid({ words: `${answer.body.approved} ${answer.body.approved === 1 ? "mark is" : "marks are"} saved.${left > 0 ? ` ${left} had changed, so nothing was saved there.` : ""}` });
      await load("to-mark");
    } catch { setSaid({ words: "The marks were not saved. Please try again.", problem: true }); } finally { setBusy(false); }
  }
  const together = [...work.reduce((all, row) => row.kind === "assignment" && row.suggestion && row.suggestion.mark !== null ? all.set(row.workId, [...(all.get(row.workId) ?? []), row]) : all, new Map<string, MarkingRow[]>()).values()].filter((rows) => rows.length > 1);
  const classCount = new Set(work.map((row) => row.classId)).size;

  return <div className="home marking" aria-busy={!data && !failed}>
    <header className="home-top"><div><h1>Marking</h1>
      {data && <p>{view === "marked" ? "Work you have marked, newest first" : work.length ? `${pieces(work.length)} from ${classCount} ${classCount === 1 ? "class" : "classes"}` : "Nothing to mark"}{data.more ? view === "marked" ? `. The newest ${data.work.length} are here.` : ". There is more. It appears here as you mark." : ""}</p>}</div></header>
    <div className="marking-tools">
      {([["to-mark", "To mark"], ["marked", "Marked"]] as const).map(([id, label]) => <InteractiveButton key={id} aria-pressed={view === id} onClick={() => { setView(id); setOpenKey(null); setSaid(null); setFailed(false); }}>{label}</InteractiveButton>)}
      {classes.length > 1 && <label>Class<select value={chosenClass} onChange={(event) => { setClassId(event.target.value); setOpenKey(null); }}><option value="">All classes</option>{classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>}
    </div>
    <div role="status">{said && !said.problem && <div className="home-unsent"><p>{said.words}</p></div>}</div>
    {failed && <div className="home-unsent" data-problem role="alert"><p>{data ? "The list could not be refreshed. It may be old." : "The work could not load."}</p><InteractiveButton onClick={() => { setFailed(false); void load(view); }}>Try again</InteractiveButton></div>}
    {!data ? !failed && <p role="status">Loading the work…</p> : !open || !draft
      ? <p>{view === "marked" ? "You have not marked any work yet." : "New work appears here when pupils hand it in."}</p>
      : <div className="marking-two">
        <section className="home-panel" aria-labelledby="work-list"><h2 id="work-list">{view === "marked" ? "Marked" : "To mark"}</h2>
          <ul className="marking-list">{work.map((row) => <li key={row.key}><button type="button" aria-current={row.key === open.key} onClick={() => show(row.key)}>
            <b>{row.pupil}</b><small>{row.title}</small><small>{row.className} · {row.mark !== null ? outOf(row.mark, row.points) : `${day(row.handedInAt)}${row.late ? ", late" : ""}`}</small></button></li>)}</ul>
          {together.map((rows) => <details key={rows[0].workId} className="marking-together"><summary>Check {rows.length} suggested marks for {rows[0].title}</summary>
            <p>The computer suggested these. Read them, then save them as your marks. Each pupil gets the comment too.</p>
            <ul>{rows.map((row) => <li key={row.key}><b>{row.pupil}: {outOf(row.suggestion!.mark!, row.points)}</b><small>{row.suggestion!.comment ?? "No comment"}</small></li>)}</ul>
            <InteractiveButton disabled={busy} onClick={() => void saveTogether(rows)}>Save these {rows.length} marks</InteractiveButton></details>)}
        </section>
        <section className="home-panel marking-work" aria-labelledby="work-open"><div><h2 id="work-open" ref={heading} tabIndex={-1}>{open.pupil}</h2><p>{open.title} · {open.className}</p><small>Handed in {day(open.handedInAt)}{open.late ? ", late" : ""}</small></div>
          {open.instructions && <p>{open.instructions}</p>}
          {open.unreadable ? <p>These answers are kept in an older form that cannot be shown here. They are not lost. Please tell your administrator before you mark this work.</p>
            : open.answers.length === 0 ? <p>No questions are stored for this homework, so there are no answers to show.</p>
            : <dl>{open.answers.map((row, index) => <div key={index}><dt>{row.question === null ? "Answer" : `${index + 1}. ${row.question}`}</dt><dd className="marking-answer">{row.answer || "No answer"}</dd></div>)}</dl>}
          <LabRuns runs={open.labRuns} className="marking-idea" />
          {open.suggestion && <div className="marking-idea"><p><b>The computer suggests {open.suggestion.mark === null ? "no mark for this work" : `${outOf(open.suggestion.mark, open.points)} (${open.suggestion.percent}%)`}.</b> You decide the mark.</p>
            {open.suggestion.reason && <p>Its reason: {open.suggestion.reason}</p>}{open.suggestion.comment && <p>Its comment: {open.suggestion.comment}</p>}
            <div className="marking-buttons">{open.suggestion.mark !== null && <InteractiveButton onClick={() => write({ mark: String(open.suggestion!.mark) })}>Use this mark</InteractiveButton>}{open.suggestion.comment && <InteractiveButton onClick={() => write({ comment: open.suggestion!.comment! })}>Use this comment</InteractiveButton>}</div></div>}
          <form noValidate onSubmit={(event) => { event.preventDefault(); void save(); }} className="marking-work">
            <label>Your mark out of {open.points}<input type="number" inputMode="decimal" min={0} max={open.points} step={open.kind === "assignment" ? 1 : "any"} value={draft.mark} aria-describedby={said?.problem ? "mark-problem" : undefined} onChange={(event) => write({ mark: event.target.value })} /></label>
            <label>Tell {open.pupil} what to do next<textarea rows={3} maxLength={2000} value={draft.comment} onChange={(event) => write({ comment: event.target.value })} /></label>
            <div role="alert">{said?.problem && <div id="mark-problem" className="home-unsent" data-problem><p>{said.words}</p></div>}</div>
            <div className="marking-buttons"><InteractiveButton primary type="submit" disabled={busy}>{busy ? "Saving…" : view === "marked" ? "Save the change" : work.length > 1 ? "Save and open next" : "Save"}</InteractiveButton>{open.href && <Link href={open.href}>See the whole homework</Link>}</div>
          </form>
        </section></div>}
  </div>;
}
