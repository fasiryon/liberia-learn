"use client";

import { useState } from "react";
import { count } from "@/components/ministry/figures";
import { useAnswer } from "@/components/ministry/useAnswer";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Paper = { id: string; schoolId: string; schoolName: string; submittedBy: string; type: string; title: string; description: string | null; fileUrl: string; status: string; moeNotes: string | null; submittedAt: string };
const TYPES: Record<string, string> = { ENROLLMENT_REPORT: "Enrolment report", TERM_SUMMARY: "Term summary", ATTENDANCE_REPORT: "Attendance report", FINANCIAL_REPORT: "Money report", INCIDENT_REPORT: "Incident report", OTHER: "Other" };
const STATES: Record<string, string> = { SUBMITTED: "New", UNDER_REVIEW: "Being read", ACKNOWLEDGED: "Accepted", RETURNED: "Sent back" };
const LIST_LIMIT = 200;

export default function MoeSubmissionsPortalPage() {
  const { data, again } = useAnswer<Paper[]>("/api/moe/submissions", Array.isArray);
  const [filter, setFilter] = useState({ school: "", type: "", status: "" });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; problem: boolean } | null>(null);
  async function review(paper: Paper, status: string, moeNotes?: string) {
    setBusy(paper.id); setSaid(null);
    try {
      const res = await fetch(`/api/moe/submissions/${paper.id}/review`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, moeNotes }) });
      if (!res.ok) throw new Error("refused");
      setSaid({ text: `${paper.title}: ${STATES[status].toLowerCase()}.`, problem: false }); again();
    } catch { setSaid({ text: `${paper.title} was not changed. Try again.`, problem: true }); } finally { setBusy(null); }
  }
  const schools = Array.from(new Map((data ?? []).map((paper) => [paper.schoolId, paper.schoolName])).entries());
  const papers = (data ?? []).filter((paper) => (!filter.school || paper.schoolId === filter.school) && (!filter.type || paper.type === filter.type) && (!filter.status || paper.status === filter.status));
  const pick = (key: keyof typeof filter, words: string, options: [string, string][]) => <label>{words}<select value={filter[key]} onChange={(event) => setFilter({ ...filter, [key]: event.target.value })}><option value="">All</option>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>;
  return <div className="home" aria-busy={data === undefined}><header className="parent-top"><h1>Papers from schools</h1><p>Read what schools sent, then accept it or send it back with a reason.</p></header><div className="parent-stack">
    {said && <p role={said.problem ? "alert" : "status"} className="home-unsent">{said.text}</p>}
    <section className="home-panel" aria-label="Choose what to see"><div className="ministry-actions">{pick("school", "School", schools)}{pick("type", "Kind", Object.entries(TYPES))}{pick("status", "State", Object.entries(STATES))}</div></section>
    <section className="home-panel" aria-label="Papers">{data === undefined ? <p role="status">Loading the papers…</p> : data === null ? <><p role="alert">The papers could not load.</p><InteractiveButton onClick={again}>Try again</InteractiveButton></> : !data.length ? <p>No school has sent a paper yet.</p> : !papers.length ? <p>No paper matches what you chose.</p> : <>
      <p>{data.length >= LIST_LIMIT ? `The newest ${LIST_LIMIT} papers.` : count(papers.length, "paper")}</p><ul className="home-list">{papers.map((paper) => <li key={paper.id}>
        <div className="home-row"><span><b>{paper.title}</b><small>{paper.schoolName} · {TYPES[paper.type] ?? paper.type} · {new Date(paper.submittedAt).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" })} · from {paper.submittedBy}</small>{paper.description && <span>{paper.description}</span>}{paper.moeNotes && <span><b>Your note:</b> {paper.moeNotes}</span>}</span><span className="staff-tag">{STATES[paper.status] ?? paper.status}</span><a className="pdv2-action" href={paper.fileUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${paper.title}`}>Open the file</a></div>
        {paper.status !== "ACKNOWLEDGED" && <details><summary>Answer this paper</summary><div className="ministry-actions">
          {paper.status !== "UNDER_REVIEW" && <InteractiveButton disabled={busy === paper.id} onClick={() => void review(paper, "UNDER_REVIEW")}>I am reading it</InteractiveButton>}
          <InteractiveButton primary disabled={busy === paper.id} onClick={() => void review(paper, "ACKNOWLEDGED")}>Accept</InteractiveButton>
          <label>Why it goes back<textarea rows={2} value={notes[paper.id] ?? ""} onChange={(event) => setNotes({ ...notes, [paper.id]: event.target.value })} /></label>
          <InteractiveButton disabled={busy === paper.id || !notes[paper.id]?.trim()} onClick={() => void review(paper, "RETURNED", notes[paper.id])}>Send back</InteractiveButton></div></details>}</li>)}</ul></>}</section>
  </div></div>;
}
