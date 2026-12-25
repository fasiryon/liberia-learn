"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { pictureFor } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { minutes } from "@/lib/teacher/homeDay";
import { describePeriod } from "@/lib/timetable/periodDisplay";
import { timetableRows, type TimetableEntry as Entry } from "@/lib/timetable/schoolTimetable";
import "@/components/student/StudentHome.css";
import "@/components/staff/AdminTimetable.css";

type Timetable = { timetable: Entry[]; teachers: Array<{ id: string; name: string }>; classes: Array<{ id: string; name: string; subject: string }> };

const SUBJECTS = ["MATH", "LITERACY", "SCIENCE", "CIVICS", "COMPUTER_SCIENCE", "ENGINEERING", "ARTS", "PE", "CAREER"];
const DAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"];
const WEEKEND = ["SATURDAY", "SUNDAY"];
const EMPTY = { classId: "", teacherId: "", subject: "", dayOfWeek: "MONDAY", periodLabel: "", startTime: "", endTime: "", room: "" };
const NOT_SAVED = "This was not saved. Your words are still here. The class may already have this period on this day.";
const dayWord = (day: string) => day.charAt(0) + day.slice(1).toLowerCase();
/** "8:00" as a time box needs it: "08:00". */
const clock = (time: string | null) => (minutes(time) === null ? "" : time!.trim().padStart(5, "0"));

export default function AdminTimetablePage() {
  const [data, setData] = useState<Timetable | null>(null);
  const [failed, setFailed] = useState(false);
  const [show, setShow] = useState("");
  const [day, setDay] = useState("MONDAY");
  const [form, setForm] = useState(EMPTY);
  const [open, setOpen] = useState<"new" | string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ problem: boolean; words: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/timetable", { cache: "no-store" });
      const body = res.ok ? await res.json() : null;
      if (![body?.timetable, body?.teachers, body?.classes].every(Array.isArray)) throw new Error("unavailable");
      setData(body); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (open) heading.current?.focus(); }, [open]);

  const start = (next: typeof EMPTY, which: string) => { setForm(next); setOpen(which); setSaid(null); };
  const edit = (row: Entry) => start({ classId: row.classId, teacherId: row.teacherId, subject: row.subject, dayOfWeek: row.dayOfWeek, periodLabel: row.periodLabel, startTime: clock(row.startTime), endTime: clock(row.endTime), room: row.room ?? "" }, row.id);
  const set = (field: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [field]: event.target.value });
  // An older label can hold its own subject ("Period 4 - SOCIAL_STUDIES"); a new choice of subject replaces it.
  const chooseClass = (id: string) => setForm({ ...form, classId: id, subject: form.subject || data!.classes.find((row) => row.id === id)?.subject || "" });

  async function send(method: "POST" | "PATCH" | "DELETE", body: object, done: string, failure: string) {
    setBusy(true); setSaid(null);
    try {
      const res = await fetch("/api/admin/timetable", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error("refused");
      setOpen(null); setForm(EMPTY); setSaid({ problem: false, words: done }); await load();
    } catch { setSaid({ problem: true, words: failure }); } finally { setBusy(false); }
  }
  function save(event: React.FormEvent) {
    event.preventDefault();
    if (form.startTime && form.endTime && form.endTime <= form.startTime) { setSaid({ problem: true, words: "The end time must be after the start time." }); return; }
    const body = { ...form, startTime: form.startTime || null, endTime: form.endTime || null, room: form.room || null };
    void send(open === "new" ? "POST" : "PATCH", open === "new" ? body : { timetableId: open, ...body }, "The timetable is saved.", NOT_SAVED);
  }
  const remove = () => { if (open && confirm("Take this period off the timetable? Any lesson placed in it goes too.")) void send("DELETE", { timetableId: open }, "The period was taken off.", "The period was not taken off. Please try again."); };

  const [kind, id] = show.split(":");
  const entries = (data?.timetable ?? []).filter((row) => !show || (kind === "class" ? row.classId === id : row.teacherId === id));
  const rows = timetableRows(entries), days = [...DAYS, ...WEEKEND.filter((day) => entries.some((row) => row.dayOfWeek === day))];
  const cell = (row: Entry) => {
    const { subject, isBreak } = describePeriod(row.periodLabel, row.subject), title = isBreak ? row.class?.name ?? "Break" : subject ? subjectLabel(subject) : "Lesson";
    return <button key={row.id} type="button" className="timetable-cell" data-picture={isBreak ? undefined : pictureFor(subject)} onClick={() => edit(row)}><b>{title}</b>
      {!isBreak && <small>{[kind !== "class" && row.class?.name, kind !== "teacher" && row.teacher?.name].filter(Boolean).join(" · ")}</small>}{row.room && <small>Room: {row.room}</small>}<span className="sr-only">. Change this period</span></button>;
  };

  return <div className="home timetable" aria-busy={!data && !failed}>
    <header className="home-top"><div><h1>Timetable</h1>{data && <p>The same every week. Teachers see their own part of it.</p>}</div>
      {data && <InteractiveButton primary onClick={() => start(EMPTY, "new")}>Add a period</InteractiveButton>}</header>
    <div role="status">{said && <p className="home-unsent" data-problem={said.problem || undefined}>{said.words}</p>}</div>
    {failed && <div className="home-unsent" data-problem role="alert"><p>{data ? "The timetable could not be refreshed. It may be old." : "The timetable could not load."}</p><InteractiveButton onClick={() => void load()}>Try again</InteractiveButton></div>}
    {!data ? !failed && <p role="status">Loading the timetable…</p> : <>
      {open && <section className="home-panel timetable-form" aria-labelledby="period-heading"><h2 id="period-heading" ref={heading} tabIndex={-1}>{open === "new" ? "Add a period" : "Change this period"}</h2>
        <form onSubmit={save}>
          <label>Class<select required value={form.classId} onChange={(event) => chooseClass(event.target.value)}><option value="">Choose a class</option>{data.classes.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          <label>Teacher<select required value={form.teacherId} onChange={set("teacherId")}><option value="">Choose a teacher</option>{data.teachers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          <label>Subject<select required value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value, periodLabel: describePeriod(form.periodLabel, null).name })}><option value="">Choose a subject</option>{SUBJECTS.map((row) => <option key={row} value={row}>{subjectLabel(row)}</option>)}</select></label>
          <label>Day<select value={form.dayOfWeek} onChange={set("dayOfWeek")}>{[...DAYS, ...WEEKEND.filter((row) => row === "SATURDAY" || row === form.dayOfWeek)].map((row) => <option key={row} value={row}>{dayWord(row)}</option>)}</select></label>
          <label>Period name<input required maxLength={40} value={form.periodLabel} placeholder="Period 1" onChange={set("periodLabel")} /></label>
          <label>Starts<input type="time" value={form.startTime} onChange={set("startTime")} /></label>
          <label>Ends<input type="time" value={form.endTime} onChange={set("endTime")} /></label>
          <label>Room, if there is one<input maxLength={80} value={form.room} onChange={set("room")} /></label>
          <div className="timetable-actions"><InteractiveButton primary type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</InteractiveButton><InteractiveButton disabled={busy} onClick={() => { setOpen(null); setSaid(null); }}>Cancel</InteractiveButton>
            {open !== "new" && <InteractiveButton disabled={busy} onClick={remove}>Take it off</InteractiveButton>}</div>
        </form></section>}
      {!data.timetable.length ? <p>The timetable is empty. {data.classes.length ? "Add the first period." : "Add your classes first."}</p> : <>
        <div className="timetable-tools"><label>Show<select value={show} onChange={(event) => setShow(event.target.value)}><option value="">The whole school</option>
          <optgroup label="One class">{data.classes.map((row) => <option key={row.id} value={`class:${row.id}`}>{row.name}</option>)}</optgroup>
          <optgroup label="One teacher">{data.teachers.map((row) => <option key={row.id} value={`teacher:${row.id}`}>{row.name}</option>)}</optgroup></select></label>
          <div className="timetable-days" role="group" aria-label="Choose a day">{days.map((row) => <button key={row} type="button" aria-pressed={row === day} onClick={() => setDay(row)}>{dayWord(row).slice(0, 3)}<span className="sr-only">{dayWord(row).slice(3)}</span></button>)}</div></div>
        {!rows.length ? <p>Nothing is on the timetable here yet.</p> : <div className="home-panel"><table className="timetable-grid"><thead><tr><th scope="col">Time</th>{days.map((row) => <th key={row} scope="col" data-shown={row === day || undefined}>{dayWord(row)}</th>)}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.key} data-break={row.isBreak || undefined}><th scope="row"><b>{row.name}</b><small>{row.time ?? "No time set"}</small></th>
            {days.map((column) => { const found = row.entries.filter((entry) => entry.dayOfWeek === column); return <td key={column} data-shown={column === day || undefined}>{found.length ? <div>{found.map(cell)}</div> : <span className="timetable-free">Free</span>}</td>; })}</tr>)}</tbody></table></div>}
      </>}
    </>}
  </div>;
}
