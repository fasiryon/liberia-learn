"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { SubjectGrade, AttendanceSummary } from "@/lib/reportCards/generateReportCard";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type ReportCardItem = {
  id: string;
  status: string;
  generatedAt: string;
  publishedAt: string | null;
  teacherComment: string | null;
  subjectGrades: SubjectGrade[];
  attendanceSummary: AttendanceSummary;
  term: {
    name: string;
    academicYear: { yearLabel: string };
  };
};

function gradeLetter(avg: number | null) {
  if (avg === null) return "—";
  if (avg >= 90) return "A";
  if (avg >= 80) return "B";
  if (avg >= 70) return "C";
  if (avg >= 60) return "D";
  return "F";
}

export default function StudentReportCardsPage() {
  const [cards, setCards] = useState<ReportCardItem[]>([]);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/student/report-cards", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setCards(d.reportCards ?? []);
        setStudentId(d.studentId ?? null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="home" aria-labelledby="reports-heading">
      <header className="home-top"><h1 id="reports-heading">My Report Cards</h1><p>Published report cards from your school.</p></header>
      {loading ? <p className="home-panel" role="status">Loading your report cards…</p>
        : error ? <p className="home-panel home-late" role="alert">{error}</p>
        : cards.length === 0 ? <div className="home-panel"><p>No published report cards yet.</p><small>Your school admin will publish them at the end of each term.</small></div>
        : <div className="pages-stack">{cards.map((card) => <ReportCard key={card.id} card={card} studentId={studentId} />)}</div>}
    </main>
  );
}

const percent = (value: number | null | undefined) => (value != null ? `${value}%` : "—");

function ReportCard({ card, studentId }: { card: ReportCardItem; studentId: string | null }) {
  const att = card.attendanceSummary;
  return (
    <section className="home-panel" aria-labelledby={`report-${card.id}`}>
      <div className="pages-top">
        <div><h2 id={`report-${card.id}`}>{card.term.name}</h2><small>Academic Year {card.term.academicYear.yearLabel}</small></div>
        <div className="pages-links">
          {studentId && <a className="pdv2-action" href={`/api/reports/progress/${studentId}`} download>Download PDF Report</a>}
          <Link className="pdv2-action" href={`/student/report-cards/${card.id}/print`} target="_blank">Print / Download</Link>
        </div>
      </div>
      <div className="pages-table" tabIndex={0} role="region" aria-label={`${card.term.name} marks`}>
        <table>
          <thead><tr><th scope="col" className="pages-name">Subject</th><th scope="col">Final</th><th scope="col">Assignments Avg</th><th scope="col">Homework</th><th scope="col">Exam</th><th scope="col">Mastery</th></tr></thead>
          <tbody>{card.subjectGrades.map((g) => <tr key={g.subject}>
            <th scope="row" className="pages-name">{subjectLabel(g.subject)}</th>
            <td><b>{gradeLetter(g.average)}</b></td><td>{percent(g.average)}</td><td>{percent(g.homeworkAverage)}</td><td>{percent(g.examScore)}</td><td>{percent(g.masteryScore)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="pages-note"><h3>Attendance</h3><p>{att.rate !== null ? `${att.rate}%` : "Not recorded"}. Present {att.present}, absent {att.absent}, late {att.late}.</p></div>
      {card.teacherComment && <div className="pages-note"><h3>Teacher Comment</h3><p>{card.teacherComment}</p></div>}
    </section>
  );
}
