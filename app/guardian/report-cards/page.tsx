"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { SubjectGrade, AttendanceSummary } from "@/lib/reportCards/generateReportCard";

type Child = { id: string; name: string };
type ReportCardItem = {
  id: string;
  teacherComment: string | null;
  subjectGrades: SubjectGrade[];
  attendanceSummary: AttendanceSummary;
  term: { name: string; academicYear: { yearLabel: string } };
};
type PageData = {
  children: Child[];
  reportCards: ReportCardItem[];
  selectedStudentId: string;
};

function gradeLetter(avg: number | null) {
  if (avg === null) return "—";
  if (avg >= 90) return "A";
  if (avg >= 80) return "B";
  if (avg >= 70) return "C";
  if (avg >= 60) return "D";
  return "F";
}

export default function GuardianReportCardsPage() {
  const [data, setData] = useState<PageData | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [loading, setLoading] = useState(true);

  function fetchData(sid = "") {
    setLoading(true);
    const url = `/api/guardian/report-cards${sid ? `?studentId=${sid}` : ""}`;
    fetch(url, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: PageData) => {
        setData(d);
        if (d.selectedStudentId) setSelectedStudentId(d.selectedStudentId);
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => { fetchData(); }, []);

  function handleChildChange(e: React.ChangeEvent<HTMLSelectElement>) {
    setSelectedStudentId(e.target.value);
    fetchData(e.target.value);
  }

  const children = data?.children ?? [];
  const cards = data?.reportCards ?? [];

  return (
    <main className="ll-dashboard-shell px-4 py-5 text-[var(--ll-text)]">
      <div className="ll-page-enter mx-auto max-w-5xl space-y-5">
        <Link
          href="/guardian/dashboard"
          className="inline-flex items-center gap-1 text-sm text-[var(--ll-text-muted)] hover:text-[var(--ll-yellow)] mb-4 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          Dashboard
        </Link>
        <div>
          <h1 className="mt-2 text-3xl font-semibold">Report Cards</h1>
        </div>

        {children.length > 1 ? (
          <label className="block space-y-1.5 text-sm">
            <span className="text-[var(--ll-text-muted)]">Child</span>
            <select
              value={selectedStudentId}
              onChange={handleChildChange}
              className="w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-4 py-2.5 text-[var(--ll-text)]"
            >
              {children.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        ) : null}

        {loading ? (
          <div className="space-y-3">
            {[1, 2].map((i) => (
              <div key={i} className="h-40 animate-pulse rounded-xl border border-[var(--ll-border)] bg-[var(--ll-surface)]" />
            ))}
          </div>
        ) : cards.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--ll-border)] p-8 text-center">
            <p className="text-sm text-[var(--ll-text-muted)]">No published report cards yet.</p>
          </div>
        ) : (
          <div className="space-y-5">
            {cards.map((card) => {
              const grades = card.subjectGrades as SubjectGrade[];
              const att = card.attendanceSummary as AttendanceSummary;
              return (
                <div key={card.id} className="ll-card space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h2 className="text-lg font-semibold">{card.term.name}</h2>
                      <p className="text-sm text-[var(--ll-text-muted)]">
                        Academic Year {card.term.academicYear.yearLabel}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {selectedStudentId && (
                        <a
                          href={`/api/reports/progress/${selectedStudentId}`}
                          download
                          className="min-h-9 rounded-full border border-emerald-600/40 bg-emerald-950/20 px-4 text-xs font-semibold text-emerald-400 hover:border-emerald-500/60 inline-flex items-center"
                        >
                          Download PDF Report
                        </a>
                      )}
                      <Link
                        href={`/student/report-cards/${card.id}/print`}
                        target="_blank"
                        className="min-h-9 rounded-full border border-[var(--ll-border)] px-4 text-xs font-semibold text-[var(--ll-text-muted)] hover:text-[var(--ll-text)] inline-flex items-center"
                      >
                        Print / Download
                      </Link>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead>
                        <tr className="border-b border-[var(--ll-border)]">
                          <th className="py-2 pr-4 text-left text-xs font-medium text-[var(--ll-text-muted)]">Subject</th>
                          <th className="px-3 py-2 text-center text-xs font-medium text-[var(--ll-text-muted)]">Avg</th>
                          <th className="px-3 py-2 text-center text-xs font-medium text-[var(--ll-text-muted)]">Homework</th>
                          <th className="px-3 py-2 text-center text-xs font-medium text-[var(--ll-text-muted)]">Exam</th>
                          <th className="px-3 py-2 text-center text-xs font-medium text-[var(--ll-text-muted)]">Final</th>
                        </tr>
                      </thead>
                      <tbody>
                        {grades.map((g) => (
                          <tr key={g.subject} className="border-b border-[var(--ll-border)] last:border-b-0">
                            <td className="py-2 pr-4 font-medium">{g.subject.replace(/_/g, " ")}</td>
                            <td className="px-3 py-2 text-center">{g.average !== null ? `${g.average}%` : "—"}</td>
                            <td className="px-3 py-2 text-center">{g.homeworkAverage != null ? `${g.homeworkAverage}%` : "—"}</td>
                            <td className="px-3 py-2 text-center text-[var(--ll-text-muted)]">
                              {g.examScore != null ? `${g.examScore}%` : "—"}
                            </td>
                            <td className="px-3 py-2 text-center font-bold text-[var(--ll-accent)]">
                              {gradeLetter(g.average)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/60 px-4 py-3">
                    <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-1">Attendance</p>
                    <p className="text-sm">
                      {att.rate !== null ? `${att.rate}%` : "Not recorded"} — Present {att.present} · Absent {att.absent} · Late {att.late}
                    </p>
                  </div>

                  {card.teacherComment ? (
                    <div className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/60 px-4 py-3">
                      <p className="text-xs font-medium text-[var(--ll-text-muted)] mb-1">Teacher Comment</p>
                      <p className="text-sm">{card.teacherComment}</p>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
