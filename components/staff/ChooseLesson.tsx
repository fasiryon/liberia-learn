"use client";

import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { minutes } from "@/lib/teacher/homeDay";

export type ChooseClass = { id: string; name: string };
/** The period a lesson is for. Without one, the teacher picks the class and time. */
export type ChooseSlot = { classId: string; subject: string | null; startTime: string | null; endTime: string | null; periodNumber: number | null };
type Lesson = { contentId: string; title: string; subject: string };
type Answer = { grade: number | null; lessons: Lesson[]; more: boolean };

const LENGTHS = [30, 45, 60, 90];
const later = (time: string, add: number) => { const total = Math.min(minutes(time)! + add, 23 * 60 + 59); return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`; };

/** Puts a lesson that already exists on a class's schedule. The server decides which lessons it offers and accepts. */
export function ChooseLesson({ classes, slot, date, dayName, onSaved, onClose }: { classes: ChooseClass[]; slot?: ChooseSlot; date: string; dayName: string; onSaved: (title: string) => void; onClose: () => void }) {
  const id = useId();
  const [classId, setClassId] = useState(slot?.classId ?? (classes.length === 1 ? classes[0].id : ""));
  const [grade, setGrade] = useState<number | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [subject, setSubject] = useState(slot?.subject ?? "");
  const [contentId, setContentId] = useState("");
  const [start, setStart] = useState("");
  const [length, setLength] = useState(45);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!classId) return;
    let open = true;
    setAnswer(null); setContentId(""); setProblem(null);
    fetch(`/api/teacher/schedule/lessons?${new URLSearchParams({ classId, ...(grade ? { grade: String(grade) } : {}) })}`, { cache: "no-store" })
      .then(async (res) => { const body = await res.json().catch(() => null); if (!res.ok || !Array.isArray(body?.lessons)) throw new Error(res.status === 403 && body?.error ? body.error : "The lessons could not load."); return body as Answer; })
      .then((body) => { if (open) setAnswer(body); }, (error: Error) => { if (open) setProblem(error.message || "The lessons could not load."); });
    return () => { open = false; };
  }, [classId, grade, attempt]);

  const subjects = [...new Set((answer?.lessons ?? []).map((row) => row.subject))];
  const lessons = (answer?.lessons ?? []).filter((row) => row.subject === subject);
  const shownGrade = grade ?? answer?.grade ?? "";

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const chosen = answer?.lessons.find((row) => row.contentId === contentId);
    if (!chosen) { setProblem("Choose a lesson first."); return; }
    setSaving(true); setProblem(null);
    try {
      const res = await fetch("/api/teacher/schedule", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        contentId, classId, scheduledDate: date, deliveryNotes: note.trim() || undefined,
        ...(slot ? { startTime: slot.startTime ?? undefined, endTime: slot.endTime ?? undefined, periodNumber: slot.periodNumber ?? undefined } : { startTime: start, endTime: later(start, length) }),
      }) });
      if (!res.ok) { const body = await res.json().catch(() => null); setProblem([403, 404, 409].includes(res.status) && body?.error ? body.error : "The lesson was not saved. Please try again."); return; }
      onSaved(chosen.title);
    } catch { setProblem("The lesson was not saved. Please try again."); } finally { setSaving(false); }
  }

  return <form className="schedule-choose" onSubmit={save} aria-label={`Choose a lesson for ${dayName}`}>
    <div className="schedule-fields">
      {!slot && <label htmlFor={`${id}-class`}>Class<select id={`${id}-class`} required value={classId} onChange={(event) => { setClassId(event.target.value); setGrade(null); }}><option value="">Choose a class</option>{classes.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label htmlFor={`${id}-grade`}>Lessons for<select id={`${id}-grade`} value={shownGrade} disabled={!classId} onChange={(event) => setGrade(Number(event.target.value))}>{!shownGrade && <option value="">Choose a grade</option>}{Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>Grade {index + 1}</option>)}</select></label>
      <label htmlFor={`${id}-subject`}>Subject<select id={`${id}-subject`} value={subjects.includes(subject) ? subject : ""} disabled={!subjects.length} onChange={(event) => { setSubject(event.target.value); setContentId(""); }}><option value="">Choose a subject</option>{subjects.map((row) => <option key={row} value={row}>{subjectLabel(row)}</option>)}</select></label>
      <label htmlFor={`${id}-lesson`} className="schedule-wide">Lesson<select id={`${id}-lesson`} required value={contentId} disabled={!lessons.length} onChange={(event) => setContentId(event.target.value)}><option value="">Choose a lesson</option>{lessons.map((row) => <option key={row.contentId} value={row.contentId}>{row.title}</option>)}</select></label>
      {!slot && <><label htmlFor={`${id}-start`}>Starts at<input id={`${id}-start`} type="time" required value={start} onChange={(event) => setStart(event.target.value)} /></label>
        <label htmlFor={`${id}-length`}>How long<select id={`${id}-length`} value={length} onChange={(event) => setLength(Number(event.target.value))}>{LENGTHS.map((row) => <option key={row} value={row}>{row} minutes</option>)}</select></label></>}
      <label htmlFor={`${id}-note`} className="schedule-wide">Note for yourself (you may leave this empty)<input id={`${id}-note`} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} /></label>
    </div>
    <div role="status">
      {classId && !answer && !problem && <p>Loading lessons…</p>}
      {answer && !answer.grade && <p>This class has no grade yet. Choose a grade to see its lessons.</p>}
      {answer?.grade && !answer.lessons.length ? <p>No finished lesson is ready for Grade {answer.grade} yet. <Link href="/teacher/lessons">See my lessons</Link></p> : null}
      {answer && answer.lessons.length > 0 && subject && !lessons.length ? <p>No finished {subjectLabel(subject)} lesson is ready for this grade. Choose another subject or grade.</p> : null}
      {answer?.more && <p>There are more lessons than this list can show.</p>}
    </div>
    {problem && <p role="alert" className="pdv2-error">{problem}</p>}
    <div className="schedule-actions">
      {classId && !answer && problem ? <InteractiveButton onClick={() => setAttempt((count) => count + 1)}>Try again</InteractiveButton> : <InteractiveButton primary type="submit" disabled={saving || !contentId}>{saving ? "Saving…" : "Put on the schedule"}</InteractiveButton>}
      <InteractiveButton onClick={onClose}>Close</InteractiveButton>
    </div>
  </form>;
}
