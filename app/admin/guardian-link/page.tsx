"use client";

import { useCallback, useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/AdminHome.css";
import "@/components/staff/AdminPeople.css";

type Pupil = { id: string; name: string; className: string | null };
type Link = { id: string; studentName: string; guardianName: string; guardianEmail: string; guardianPhone: string | null; preferredChannel: string | null; relation: string | null };
const EMPTY = { studentId: "", guardianName: "", guardianEmail: "", relation: "", guardianCountryCode: "+231", guardianPhone: "", preferredChannel: "EMAIL" };
const CHANNEL: Record<string, string> = { EMAIL: "By email", SMS: "By text message", BOTH: "By email and text message" };
const REASONS: Record<string, string> = { "Guardian belongs to another school": "This email belongs to a parent at another school.", "Account cannot receive a guardian invite": "This email belongs to an account that is not a parent's." };
const PAGE = 25;

export default function AdminParentsPage() {
  const [pupils, setPupils] = useState<Pupil[] | null>(null);
  const [links, setLinks] = useState<Link[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [texts, setTexts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState(PAGE);

  const load = useCallback(async () => {
    const read = async (url: string, name: string) => { const res = await fetch(url, { cache: "no-store" }); const body = res.ok ? await res.json() : null; if (!Array.isArray(body?.[name])) throw new Error("unavailable"); return body[name]; };
    void read("/api/admin/students", "students").then(setPupils, () => setPupils(null));
    try { setLinks(await read("/api/admin/guardian-link", "links")); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const set = (field: keyof typeof EMPTY) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [field]: event.target.value });

  async function add(event: React.FormEvent) {
    event.preventDefault(); setProblem(null);
    if (form.preferredChannel !== "EMAIL" && (!form.guardianPhone.trim() || !texts)) { setProblem("To send text messages, give a phone number and tick that the parent agreed."); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/guardian-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, guardianPhone: form.guardianPhone.trim() || undefined, smsOptIn: texts }) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.inviteUrl) { setProblem(`${REASONS[body?.error] ?? "The parent was not invited."} Your words are still here.`); return; }
      setInvite(body.inviteUrl); setCopied(false); setForm(EMPTY); setTexts(false); setOpen(false); void load();
    } catch { setProblem("The parent was not invited. Your words are still here. Please try again."); } finally { setBusy(false); }
  }

  const wanted = search.trim().toLowerCase();
  const found = (links ?? []).filter((row) => !wanted || [row.guardianName, row.studentName, row.guardianEmail, row.guardianPhone].some((value) => value?.toLowerCase().includes(wanted)));
  return <div className="home people" aria-busy={!links && !failed}>
    <header className="home-top"><div><h1>Parents</h1><p>A parent sees only the children they are linked to.</p></div><InteractiveButton primary aria-expanded={open} aria-controls="add-parent" onClick={() => { setOpen(!open); setInvite(null); setProblem(null); }}>{open ? "Close" : "Add a parent"}</InteractiveButton></header>
    {invite && <section className="home-panel" role="status"><h2>The invite is ready</h2><p>Send this link to the parent only. Whoever opens it is linked to the child. It works for 7 days.</p><p className="people-link">{invite}</p>
      <div className="people-actions"><InteractiveButton primary onClick={() => void navigator.clipboard.writeText(invite).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy the link"}</InteractiveButton><InteractiveButton onClick={() => setInvite(null)}>Done</InteractiveButton></div></section>}
    {open && <section id="add-parent" className="home-panel" aria-labelledby="add-heading"><h2 id="add-heading">Add a parent</h2>{pupils === null ? <p>The pupils could not load, so a parent cannot be added now.</p> : <form onSubmit={add}>
      <label>Child<select required value={form.studentId} onChange={set("studentId")}><option value="">Choose a pupil</option>{[...pupils].sort((a, b) => a.name.localeCompare(b.name)).map((row) => <option key={row.id} value={row.id}>{row.name}{row.className ? ` · ${row.className}` : ""}</option>)}</select></label>
      <label>Parent&apos;s name<input value={form.guardianName} onChange={set("guardianName")} /></label>
      <label>Parent&apos;s email<input required type="email" value={form.guardianEmail} onChange={set("guardianEmail")} /></label>
      <label>Who they are to the child<input value={form.relation} placeholder="Mother, father, aunt" onChange={set("relation")} /></label>
      <label>Country code<input value={form.guardianCountryCode} onChange={set("guardianCountryCode")} /></label>
      <label>Phone<input type="tel" value={form.guardianPhone} onChange={set("guardianPhone")} /><small>A parent who is new here cannot join without one.</small></label>
      <label>How to reach them<select value={form.preferredChannel} onChange={set("preferredChannel")}>{Object.entries(CHANNEL).map(([value, words]) => <option key={value} value={value}>{words}</option>)}</select></label>
      <label className="people-check"><input type="checkbox" checked={texts} onChange={(event) => setTexts(event.target.checked)} />The parent agreed to get text messages</label>
      <div className="people-actions"><InteractiveButton primary type="submit" disabled={busy}>{busy ? "Making the invite…" : "Make the invite"}</InteractiveButton></div></form>}
      <p role="alert">{problem}</p></section>}
    {failed && <div className="home-unsent" data-problem role="alert"><p>{links ? "The list could not be refreshed. It may be old." : "The parents could not load."}</p><InteractiveButton onClick={() => void load()}>Try again</InteractiveButton></div>}
    {!links ? !failed && <p role="status">Loading the parents…</p> : !links.length ? <p>No parent is linked to a child yet.</p> : <section className="home-panel" aria-label="Parents">
      <label className="people-find">Find a parent<input type="search" value={search} placeholder="Parent, child, phone or email" onChange={(event) => { setSearch(event.target.value); setShown(PAGE); }} /></label>
      {!found.length ? <p role="status">No parent matches that.</p> : <ul className="home-list">{found.slice(0, shown).map((row) => <li key={row.id}><div className="home-row"><span><b>{row.guardianName}</b><small>{row.relation ? `${row.relation} of ${row.studentName}` : `Linked to ${row.studentName}`}</small><small>{[row.guardianPhone, row.guardianEmail, CHANNEL[row.preferredChannel ?? "EMAIL"]].filter(Boolean).join(" · ")}</small></span><span className="staff-tag">Linked</span></div></li>)}</ul>}
      {found.length > shown && <><p>Showing {shown} of {found.length}.</p><InteractiveButton onClick={() => setShown(shown + PAGE)}>Show more</InteractiveButton></>}
    </section>}
  </div>;
}
