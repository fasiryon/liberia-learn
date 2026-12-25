"use client";

import { useCallback, useEffect, useState } from "react";
import type { AttendanceSummary, SubjectGrade } from "@/lib/reportCards/generateReportCard";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { ParentHeader } from "./ParentHeader";

type Person = { id: string; name: string; first: string; grade: number | null; school: string | null };
type Card = { id: string; generatedAt: string; publishedAt: string | null; subjectGrades: SubjectGrade[]; attendanceSummary: AttendanceSummary; teacherComment: string | null; principalComment: string | null; term: { name: string; academicYear: { yearLabel: string } } };
const percent = (value: number | null | undefined) => (value === null || value === undefined ? "No mark" : `${value}%`);

/** Only cards the school has given out: the server sends no others. */
export function ParentReports({ family, child }: { family: readonly Person[]; child: Person }) {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try { const res = await fetch(`/api/guardian/report-cards?studentId=${encodeURIComponent(child.id)}`, { cache: "no-store" }); const body = res.ok ? await res.json() : null; if (!Array.isArray(body?.reportCards)) throw new Error("unavailable"); setCards(body.reportCards); setFailed(false); } catch { setFailed(true); }
  }, [child.id]);
  useEffect(() => { void load(); }, [load]);
  return <div className="home" aria-busy={!cards && !failed}><ParentHeader title="Reports" family={family} child={child} /><div className="parent-stack">
    {failed ? <div className="home-unsent" data-problem role="alert"><p>The report cards could not load.</p><InteractiveButton onClick={() => void load()}>Try again</InteractiveButton></div> : !cards ? <p role="status">Loading the report cards…</p>
      : <section className="home-panel" aria-labelledby="cards-heading"><h2 id="cards-heading">Report cards</h2>{!cards.length ? <p>No report card has been given out yet. Your school will tell you.</p> : <ul className="home-list">{cards.map((card) => <li key={card.id}><details open={cards.length === 1}><summary>{card.term.name}, {card.term.academicYear.yearLabel}</summary>
        {card.publishedAt && <p>Given out {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(card.publishedAt))}</p>}
        <div className="parent-table"><table><thead><tr><th scope="col">Subject</th><th scope="col">Average</th><th scope="col">Homework</th><th scope="col">Final</th></tr></thead>
          <tbody>{card.subjectGrades.map((row) => <tr key={row.subject}><th scope="row">{subjectLabel(row.subject)}</th><td>{percent(row.average)}</td>{/* No exam is recorded yet. On older cards examScore holds the homework average. */}<td>{percent(row.homeworkAverage ?? row.examScore)}</td><td>{percent(row.finalGrade)}</td></tr>)}</tbody></table></div>
        {card.attendanceSummary && <p>Attendance: {card.attendanceSummary.present} in school, {card.attendanceSummary.absent} away, {card.attendanceSummary.late} late.</p>}
        {card.teacherComment && <p><b>Teacher:</b> {card.teacherComment}</p>}{card.principalComment && <p><b>Principal:</b> {card.principalComment}</p>}</details></li>)}</ul>}</section>}
    <section className="home-panel" aria-labelledby="other-heading"><h2 id="other-heading">Other reports</h2><ul className="home-list">
      <li><div className="home-row"><span><b>Progress report</b><small>The last 90 days, to print or keep</small></span><a className="pdv2-action" href={`/api/reports/progress/${encodeURIComponent(child.id)}`} download>Download</a></div></li>
      <li><div className="home-row"><span><b>Placement tests</b><small>Which level {child.first} was placed in</small></span><InteractiveButton href={`/guardian/student/${encodeURIComponent(child.id)}`} aria-label="Open placement tests">Open</InteractiveButton></div></li></ul></section>
  </div></div>;
}
