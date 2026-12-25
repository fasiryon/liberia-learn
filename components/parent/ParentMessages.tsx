"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { buildThreads } from "@/components/messaging/MessagingCenter";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { sendToTeacher } from "./sendToTeacher";

type Message = Parameters<typeof buildThreads>[0][number];
type Person = { id: string; name: string; teachers: Array<{ id: string; name: string; subjects: string[] }> | null };
type Talk = { key: string; studentId: string; teacherId: string; teacher: string; about: string; subjects: string[]; messages: Message[]; canWrite: boolean };
const when = (value: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Monrovia" }).format(new Date(value));

export function ParentMessages({ family, child }: { family: Person[]; child: string }) {
  const router = useRouter();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { const res = await fetch("/api/guardian/messages", { cache: "no-store" }); const body = res.ok ? await res.json() : null; if (!Array.isArray(body)) throw new Error("unavailable"); setMessages(body); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  /** Every teacher of every child, and any earlier talk with someone who no longer teaches them. */
  const talks = useMemo<Talk[]>(() => {
    const threads = buildThreads(messages ?? []);
    const now = family.flatMap((person) => (person.teachers ?? []).map((row) => ({ key: `${row.id}:${person.id}`, studentId: person.id, teacherId: row.id, teacher: row.name, about: person.name, subjects: row.subjects, canWrite: true, messages: threads.find((thread) => thread.teacherId === row.id && thread.studentId === person.id)?.messages ?? [] })));
    const before = threads.filter((thread) => !now.some((row) => row.teacherId === thread.teacherId && row.studentId === thread.studentId)).map((thread) => ({ key: `${thread.teacherId}:${thread.studentId}`, studentId: thread.studentId, teacherId: thread.teacherId, teacher: thread.teacherName, about: thread.studentName, subjects: [], canWrite: false, messages: thread.messages }));
    const last = (row: Talk) => row.messages.at(-1)?.sentAt ?? "";
    return [...now, ...before].sort((a, b) => last(b).localeCompare(last(a)) || Number(b.studentId === child) - Number(a.studentId === child) || a.teacher.localeCompare(b.teacher));
  }, [messages, family, child]);
  const fresh = (row: Talk) => row.messages.filter((message) => !message.read && message.fromRole === "teacher");
  const talk = talks.find((row) => row.key === open) ?? null;

  async function show(row: Talk) {
    setOpen(row.key); setProblem(null);
    const read = await Promise.all(fresh(row).map(async (message) => (await fetch(`/api/guardian/messages/${message.messageId}/read`, { method: "PATCH" }).then((res) => res.ok, () => false)) && message.messageId));
    const ids = new Set(read.filter(Boolean));
    if (ids.size) { setMessages((current) => current && current.map((message) => (ids.has(message.messageId) ? { ...message, read: true } : message))); router.refresh(); }
  }
  async function send(event: React.FormEvent) {
    event.preventDefault(); if (!talk) return;
    setBusy(true); setProblem(null);
    if (await sendToTeacher({ studentId: talk.studentId, teacherId: talk.teacherId, body: drafts[talk.key] ?? "" })) { setDrafts((current) => ({ ...current, [talk.key]: "" })); await load(); }
    else setProblem("The message was not sent. Your words are still here. Please try again.");
    setBusy(false);
  }
  const missing = family.some((person) => person.teachers === null);

  return <div className="home" aria-busy={!messages && !failed}><header className="parent-top"><h1>Messages</h1></header><div className="parent-stack">
    {failed && <div className="home-unsent" data-problem role="alert"><p>{messages ? "New messages could not load. What you see may be old." : "Your messages could not load."}</p><InteractiveButton onClick={() => void load()}>Try again</InteractiveButton></div>}
    {missing && <p role="status">Some teachers could not load, so the list may be missing someone.</p>}
    {!messages ? !failed && <p role="status">Loading your messages…</p> : talk ? <section className="home-panel" aria-labelledby="talk-heading">
      <InteractiveButton onClick={() => setOpen(null)}>All messages</InteractiveButton>
      <div><h2 id="talk-heading">{talk.teacher}</h2><small>{[talk.subjects.map(subjectLabel).join(", "), `about ${talk.about}`].filter(Boolean).join(" · ")}</small></div>
      {talk.messages.length ? <ul className="parent-chat">{talk.messages.map((message) => <li key={message.messageId} data-mine={message.fromRole === "guardian" || undefined}><small>{message.fromRole === "guardian" ? "You" : talk.teacher} · {when(message.sentAt)}</small>{message.body}</li>)}</ul> : <p>No messages yet.</p>}
      {talk.canWrite ? <form className="parent-write" onSubmit={send}><label>Write to {talk.teacher}<textarea required rows={3} maxLength={1000} value={drafts[talk.key] ?? ""} onChange={(event) => setDrafts({ ...drafts, [talk.key]: event.target.value })} /></label>
        <div className="parent-picks"><InteractiveButton primary type="submit" disabled={busy || !(drafts[talk.key] ?? "").trim()}>{busy ? "Sending…" : "Send"}</InteractiveButton></div><p role="alert">{problem}</p></form>
        : <p>This teacher is not teaching {talk.about} now, so you cannot write here.</p>}
    </section> : !talks.length ? !missing && <p>No teacher is set for your child yet, so there is nobody to write to.</p>
      : <section className="home-panel" aria-label="Teachers"><ul className="home-list">{talks.map((row) => { const news = fresh(row).length, last = row.messages.at(-1); return <li key={row.key}><div className="home-row"><span><b>{row.teacher}</b><small>{[row.subjects.map(subjectLabel).join(", "), `about ${row.about}`].filter(Boolean).join(" · ")}</small><small>{last ? `${last.fromRole === "guardian" ? "You" : row.teacher}, ${when(last.sentAt)}` : "No messages yet"}</small></span>
        {news > 0 && <span className="staff-tag">{news} new</span>}<InteractiveButton onClick={() => void show(row)} aria-label={`${last ? "Open" : "Write to"} ${row.teacher}, about ${row.about}`}>{last ? "Open" : "Write"}</InteractiveButton></div></li>; })}</ul></section>}
  </div></div>;
}
