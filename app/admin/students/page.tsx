"use client";

import { useCallback, useEffect, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { SignInDetails, type NewSignIn } from "@/components/staff/SignInDetails";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/AdminHome.css";
import "@/components/staff/AdminPeople.css";

type Pupil = { id: string; name: string; loginId: string | null; currentGrade: number | null; className: string | null };
type ClassInfo = { id: string; name: string; subject: string };
const EMPTY = { firstName: "", lastName: "", grade: "", classId: "", dateOfBirth: "", gender: "", studentId: "", email: "", phone: "" };
const PAGE = 25;
/** What the school can put right itself. Anything else gets the plain sentence. */
const REASONS: Record<string, string> = {
  "Duplicate student with same name and date of birth": "A pupil with this name and date of birth is already in your school.",
  "School code is required before creating student accounts": "Your school needs a school code first. You can set it in Settings.",
  "Invalid date of birth": "Please check the date of birth.",
};

export default function AdminPupilsPage() {
  const [pupils, setPupils] = useState<Pupil[] | null>(null);
  const [classes, setClasses] = useState<ClassInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [signIn, setSignIn] = useState<NewSignIn | null>(null);

  const load = useCallback(async () => {
    const read = async (url: string, name: string) => { const res = await fetch(url, { cache: "no-store" }); const body = res.ok ? await res.json() : null; if (!Array.isArray(body?.[name])) throw new Error("unavailable"); return body[name]; };
    void read("/api/admin/classes", "classes").then(setClasses, () => setClasses(null));
    try { setPupils(await read("/api/admin/students", "students")); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const set = (field: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [field]: event.target.value });

  async function add(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setProblem(null);
    try {
      const extra = Object.fromEntries((["dateOfBirth", "gender", "studentId", "email", "phone"] as const).flatMap((field) => form[field].trim() ? [[field, form[field].trim()]] : []));
      const res = await fetch("/api/admin/students", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ firstName: form.firstName.trim(), lastName: form.lastName.trim(), grade: Number(form.grade), classId: form.classId, ...extra }) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.tempPin) { setProblem(`${REASONS[body?.error] ?? "The pupil was not added."} Your words are still here.`); return; }
      setSignIn({ userId: body.userId, name: `${form.firstName.trim()} ${form.lastName.trim()}`, loginId: body.loginId ?? null, tempPin: body.tempPin, phone: body.phone ?? null });
      setForm(EMPTY); setOpen(false); void load();
    } catch { setProblem("The pupil was not added. Your words are still here. Please try again."); } finally { setBusy(false); }
  }

  const wanted = search.trim().toLowerCase();
  const found = (pupils ?? []).filter((row) => !wanted || [row.name, row.className, row.loginId].some((value) => value?.toLowerCase().includes(wanted))).sort((a, b) => a.name.localeCompare(b.name));
  return <div className="home people" aria-busy={!pupils && !failed}>
    <header className="home-top"><div><h1>Pupils</h1>{pupils && <p>{pupils.length} {pupils.length === 1 ? "pupil" : "pupils"} in your school</p>}</div>
      <div className="people-actions"><InteractiveButton primary aria-expanded={open} aria-controls="add-pupil" onClick={() => { setOpen(!open); setSignIn(null); setProblem(null); }}>{open ? "Close" : "Add a pupil"}</InteractiveButton><InteractiveButton href="/admin/students/import">Add many from a file</InteractiveButton></div></header>
    {signIn && <SignInDetails person={signIn} onClose={() => setSignIn(null)} />}
    {open && <section id="add-pupil" className="home-panel" aria-labelledby="add-heading"><h2 id="add-heading">Add a pupil</h2>
      {classes === null ? <p>Your classes could not load, so a pupil cannot be added now.</p> : !classes.length ? <><p>Add a class first. Every pupil goes into a class.</p><InteractiveButton href="/admin/classes">Add a class</InteractiveButton></> : <form onSubmit={add}>
        <label>First name<input required value={form.firstName} onChange={set("firstName")} /></label>
        <label>Last name<input required value={form.lastName} onChange={set("lastName")} /></label>
        <label>Grade<select required value={form.grade} onChange={set("grade")}><option value="">Choose a grade</option>{Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>Grade {index + 1}</option>)}</select></label>
        <label>Class<select required value={form.classId} onChange={set("classId")}><option value="">Choose a class</option>{classes.map((row) => <option key={row.id} value={row.id}>{row.name} · {subjectLabel(row.subject)}</option>)}</select></label>
        <label>Date of birth, if known<input type="date" value={form.dateOfBirth} onChange={set("dateOfBirth")} /></label>
        <label>Gender, if you record it<select value={form.gender} onChange={set("gender")}><option value="">Not given</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></label>
        <label>Phone, if there is one<input type="tel" value={form.phone} onChange={set("phone")} /></label>
        <label>Email, if there is one<input type="email" value={form.email} onChange={set("email")} /></label>
        <label>School ID, if they have one<input value={form.studentId} onChange={set("studentId")} /><small>Leave this empty and one is made.</small></label>
        <div className="people-actions"><InteractiveButton primary type="submit" disabled={busy}>{busy ? "Adding…" : "Add this pupil"}</InteractiveButton></div></form>}
      <p role="alert">{problem}</p></section>}
    {failed && <div className="home-unsent" data-problem role="alert"><p>{pupils ? "The list could not be refreshed. It may be old." : "The pupils could not load."}</p><InteractiveButton onClick={() => void load()}>Try again</InteractiveButton></div>}
    {!pupils ? !failed && <p role="status">Loading the pupils…</p> : !pupils.length ? <p>No pupils yet. Add the first one, or add many from a file.</p> : <section className="home-panel" aria-label="Pupils">
      <label className="people-find">Find a pupil<input type="search" value={search} placeholder="Name, class or school ID" onChange={(event) => { setSearch(event.target.value); setShown(PAGE); }} /></label>
      {!found.length ? <p role="status">No pupil matches that.</p> : <ul className="home-list">{found.slice(0, shown).map((row) => <li key={row.id}><div className="home-row"><span><b>{row.name}</b><small>{[row.className ?? "Not in a class yet", row.currentGrade && row.className?.trim() !== `Grade ${row.currentGrade}` && `Grade ${row.currentGrade}`, row.loginId && `ID ${row.loginId}`].filter(Boolean).join(" · ")}</small></span>
        <InteractiveButton href={`/admin/students/${encodeURIComponent(row.id)}`} aria-label={`Open ${row.name}`}>Open</InteractiveButton></div></li>)}</ul>}
      {found.length > shown && <><p>Showing {shown} of {found.length}.</p><InteractiveButton onClick={() => setShown(shown + PAGE)}>Show more</InteractiveButton></>}
    </section>}
  </div>;
}
