"use client";

import { useCallback, useEffect, useState } from "react";
import { SignInDetails, type NewSignIn } from "@/components/staff/SignInDetails";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/AdminHome.css";
import "@/components/staff/AdminPeople.css";

type Teacher = { id: string; name: string; email: string | null; loginId: string | null; phone: string | null; classes: Array<{ id: string; name: string; subject: string }>; subjectSpecialty: string | null; status: "ACTIVE" | "INACTIVE" };
const EMPTY = { fullName: "", email: "", phone: "", subjectSpecialty: "" };
/** An address the system made up because none was given. It reaches nobody. */
const realEmail = (email: string | null) => (email && !email.endsWith("@teacher.local") ? email : null);

export function AdminTeachersManager() {
  const [teachers, setTeachers] = useState<Teacher[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Teacher | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ problem: boolean; words: string } | null>(null);
  const [signIn, setSignIn] = useState<NewSignIn | null>(null);

  const load = useCallback(async () => {
    try { const res = await fetch("/api/admin/teachers", { cache: "no-store" }); const body = res.ok ? await res.json() : null; if (!Array.isArray(body?.teachers)) throw new Error("unavailable"); setTeachers(body.teachers); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const set = (field: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [field]: event.target.value });
  const start = (teacher: Teacher | "new") => { setOpen(teacher); setSaid(null); setSignIn(null); setForm(teacher === "new" ? EMPTY : { fullName: teacher.name, email: realEmail(teacher.email) ?? "", phone: teacher.phone ?? "", subjectSpecialty: teacher.subjectSpecialty ?? "" }); };

  async function send(method: "POST" | "PATCH", body: object, failure: string, done: (answer: any) => void) {
    setBusy(true); setSaid(null);
    try {
      const res = await fetch("/api/admin/teachers", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error("refused");
      done(await res.json()); await load();
    } catch { setSaid({ problem: true, words: failure }); } finally { setBusy(false); }
  }
  function save(event: React.FormEvent) {
    event.preventDefault();
    const values = { fullName: form.fullName.trim(), email: form.email.trim(), phone: form.phone.trim(), subjectSpecialty: form.subjectSpecialty.trim() };
    if (!values.email && !values.phone) { setSaid({ problem: true, words: "Give an email address or a phone number, so the teacher can be reached." }); return; }
    const failure = "This was not saved. Your words are still here. Please check them and try again.";
    if (open === "new") void send("POST", Object.fromEntries(Object.entries(values).filter(([, value]) => value)), failure, (answer) => { setOpen(null); setSignIn({ userId: answer.userId, name: values.fullName, loginId: answer.loginId ?? null, tempPin: answer.tempPin, phone: answer.phone ?? null }); });
    else if (open) void send("PATCH", { id: open.id, action: "edit", ...values }, failure, () => { setOpen(null); setSaid({ problem: false, words: `${values.fullName} is saved.` }); });
  }
  const newPin = (row: Teacher) => { if (confirm(`Give ${row.name} a new PIN? The old PIN stops working and they are signed out everywhere.`)) void send("PATCH", { id: row.id, action: "resendInvite", subjectSpecialty: row.subjectSpecialty ?? "" }, "A new PIN was not made. Please try again.", (answer) => { setOpen(null); setSignIn({ userId: answer.userId, name: row.name, loginId: answer.loginId ?? row.loginId, tempPin: answer.tempPin, phone: answer.phone ?? null }); }); };
  const close = (row: Teacher) => { if (confirm(`Close the account of ${row.name}? They are signed out and cannot sign in. Their classes and marks stay.`)) void send("PATCH", { id: row.id, action: "deactivate" }, "The account was not closed. Please try again.", () => setSaid({ problem: false, words: `The account of ${row.name} is closed.` })); };

  const wanted = search.trim().toLowerCase();
  const found = (teachers ?? []).filter((row) => !wanted || [row.name, row.email, row.phone, row.subjectSpecialty, ...row.classes.map((item) => item.name)].some((value) => value?.toLowerCase().includes(wanted))).sort((a, b) => a.name.localeCompare(b.name));
  return <div className="home people" aria-busy={!teachers && !failed}>
    <header className="home-top"><div><h1>Teachers</h1>{teachers && <p>{teachers.length} {teachers.length === 1 ? "teacher" : "teachers"} in your school</p>}</div><InteractiveButton primary onClick={() => start("new")}>Add a teacher</InteractiveButton></header>
    <div role="status">{said && <p className="home-unsent" data-problem={said.problem || undefined}>{said.words}</p>}</div>
    {signIn && <SignInDetails person={signIn} onClose={() => setSignIn(null)} />}
    {open && <section className="home-panel" aria-labelledby="teacher-heading"><h2 id="teacher-heading">{open === "new" ? "Add a teacher" : `Change ${open.name}`}</h2><form onSubmit={save}>
      <label>Full name<input required value={form.fullName} onChange={set("fullName")} /></label>
      <label>Email<input type="email" value={form.email} onChange={set("email")} /></label>
      <label>Phone<input type="tel" value={form.phone} onChange={set("phone")} /></label>
      <label>Main subject, if there is one<input value={form.subjectSpecialty} onChange={set("subjectSpecialty")} /></label>
      <div className="people-actions"><InteractiveButton primary type="submit" disabled={busy}>{busy ? "Saving…" : open === "new" ? "Add this teacher" : "Save"}</InteractiveButton><InteractiveButton disabled={busy} onClick={() => { setOpen(null); setSaid(null); }}>Cancel</InteractiveButton></div></form></section>}
    {failed && <div className="home-unsent" data-problem role="alert"><p>{teachers ? "The list could not be refreshed. It may be old." : "The teachers could not load."}</p><InteractiveButton onClick={() => void load()}>Try again</InteractiveButton></div>}
    {!teachers ? !failed && <p role="status">Loading the teachers…</p> : !teachers.length ? <p>No teachers yet. Add the first one.</p> : <section className="home-panel" aria-label="Teachers">
      <label className="people-find">Find a teacher<input type="search" value={search} placeholder="Name, class, phone or email" onChange={(event) => setSearch(event.target.value)} /></label>
      {!found.length ? <p role="status">No teacher matches that.</p> : <ul className="home-list">{found.map((row) => { const closed = row.status === "INACTIVE"; return <li key={row.id}><div className="home-row">
        <span><b>{row.name}</b><small>{[row.subjectSpecialty, row.classes.length ? row.classes.map((item) => item.name).join(", ") : "No class yet"].filter(Boolean).join(" · ")}</small><small>{[row.phone, realEmail(row.email), row.loginId && `ID ${row.loginId}`].filter(Boolean).join(" · ")}</small></span>
        {closed && <span className="staff-tag">Account closed</span>}
        {/* A closed account opens again only with a new PIN, so it has no other button. */}
        <div className="people-actions">{!closed && <InteractiveButton disabled={busy} onClick={() => start(row)}>Change</InteractiveButton>}<InteractiveButton disabled={busy} onClick={() => newPin(row)}>{closed ? "Open again with a new PIN" : "New PIN"}</InteractiveButton>{!closed && <InteractiveButton disabled={busy} onClick={() => close(row)}>Close account</InteractiveButton>}</div>
      </div></li>; })}</ul>}
    </section>}
  </div>;
}
