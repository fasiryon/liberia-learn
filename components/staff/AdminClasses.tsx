"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { classNeeds as needs, type SchoolClass } from "@/lib/admin/classNeeds";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/AdminHome.css";

const SUBJECTS = ["MATH", "LITERACY", "SCIENCE", "CIVICS", "COMPUTER_SCIENCE", "ENGINEERING", "ARTS", "PE", "CAREER"];
const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

export function AdminClasses({ classes, schoolDay }: { classes: SchoolClass[] | null; schoolDay: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: "", subject: "", gradeLevel: "" });
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ problem: boolean; words: string } | null>(null);

  async function add(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setSaid(null);
    try {
      const res = await fetch("/api/admin/classes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: form.name.trim(), subject: form.subject, gradeLevel: form.gradeLevel ? Number(form.gradeLevel) : null }) });
      if (!res.ok) throw new Error("not added");
      setSaid({ problem: false, words: `${form.name.trim()} was added. Now choose its teacher and add its pupils.` }); setForm({ name: "", subject: "", gradeLevel: "" }); setOpen(false); router.refresh();
    } catch { setSaid({ problem: true, words: "The class was not added. Your words are still here. Please try again." }); } finally { setBusy(false); }
  }

  return <div className="home">
    <header className="home-top"><div><h1>Classes</h1>{classes && <p>{count(classes.length, "class", "classes")} in your school</p>}</div>
      <InteractiveButton primary aria-expanded={open} aria-controls="add-class" onClick={() => setOpen(!open)}>{open ? "Close" : "Add a class"}</InteractiveButton></header>
    <div role="status">{said && <p className="home-unsent" data-problem={said.problem || undefined}>{said.words}</p>}</div>
    {open && <section id="add-class" className="home-panel admin-add"><h2>Add a class</h2><form onSubmit={add}>
      <label>Class name<input required minLength={2} maxLength={80} value={form.name} placeholder="Grade 4 A" onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label>Subject<select required value={form.subject} onChange={(event) => setForm({ ...form, subject: event.target.value })}><option value="">Choose a subject</option>{SUBJECTS.map((subject) => <option key={subject} value={subject}>{subjectLabel(subject)}</option>)}</select></label>
      <label>Grade<select value={form.gradeLevel} onChange={(event) => setForm({ ...form, gradeLevel: event.target.value })}><option value="">Not set</option>{Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>Grade {index + 1}</option>)}</select></label>
      <InteractiveButton primary type="submit" disabled={busy}>{busy ? "Adding…" : "Add this class"}</InteractiveButton></form></section>}
    {!classes ? <div className="home-unsent" data-problem role="alert"><p>Your classes could not load.</p><InteractiveButton onClick={() => router.refresh()}>Try again</InteractiveButton></div>
      : !classes.length ? <p>No classes yet. Add your first class.</p>
      : <ul className="admin-classes">{classes.map((row) => <li key={row.id}><SubjectPicture subject={row.subject} /><div><h2>{row.name}</h2>
          <small>{subjectLabel(row.subject)} · {count(row.pupils, "pupil")}</small>{row.teacher && <small>{row.teacher}</small>}
          <small>{count(row.lessonsThisMonth, "lesson")} taught this month</small>
          <small>{row.average === null ? "Not enough work yet" : `${row.average}% average in assessed work`}</small>
          <small>{row.attendance30 === null ? "No attendance in 30 days" : `${row.attendance30}% here in the last 30 days`}</small>
          {needs(row, schoolDay) && <span className="staff-tag">{needs(row, schoolDay)}</span>}</div></li>)}</ul>}
  </div>;
}
