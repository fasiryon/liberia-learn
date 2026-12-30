"use client";

import { useEffect, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type ClassSummary = {
  classId: string;
  className: string;
  overview: string;
  assignmentsSummary: string;
  weakTopicsSummary: string;
  topStudentsSummary: string;
  findingItHardSummary: string;
  notStartedOrAwaySummary: string;
  recommendedActionsSummary: string;
  lessonCount: number;
  lessonCompletionRate: number | null;
  assignmentSubmissionRate: number | null;
  averageQuizScore: number | null;
  weakestLessonTitle: string | null;
  absencesThisWeek: number | null;
  enrolledStudentCount: number;
  weakTopics: string[];
  recommendedNextWeekActions: string[];
};

type WeeklyReport = {
  weekStart: string;
  weekEnd: string;
  generatedAt: string;
  classes: ClassSummary[];
  totalLessons: number;
  totalAbsences: number | null;
  overallCompletionRate: number | null;
  savedLessonPlans: Array<{
    id: string;
    lessonTitle: string;
    contentId: string | null;
    classId: string | null;
    subject: string | null;
    plannedDate: string | null;
    weekStart: string | null;
    bindingStatus: string;
    slotType: string | null;
    slotId: string | null;
    createdAt: string;
  }>;
};

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-LR", {
    weekday: "short",
    month: "short",
    day: "numeric",
    // Liberia keeps UTC all year. A computer set to another place must not move the day.
    timeZone: "UTC",
  });
}

function Rate({ label, value, none }: { label: string; value: number | null; none: string }) {
  return <div><dt>{label}</dt><dd>{value === null ? none : `${value}%`}</dd>{value !== null && <progress className="staff-bar" max={100} value={value} aria-label={label} />}</div>;
}

export default function TeacherWeeklyReportPage() {
  const [report, setReport] = useState<WeeklyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/teacher/weekly-report")
      .then((r) => {
        if (!r.ok) throw new Error("The report could not load. Open this page again.");
        return r.json();
      })
      .then(setReport)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>This week</h1>{report && <p>{formatDate(report.weekStart)} to {formatDate(report.weekEnd)}</p>}</div>
        <div className="staff-buttons"><InteractiveButton primary href="/teacher/schedule?planning=next-week">Plan next week</InteractiveButton><InteractiveButton href="/teacher/timetable">My timetable</InteractiveButton></div>
      </header>
      {loading && <p role="status">Loading…</p>}
      {error && <p className="home-panel home-late" role="alert">{error}</p>}
      {report && !loading && <div className="staff-stack">
        <dl className="staff-counts">
          <div><dt>Lessons finished</dt><dd>{report.overallCompletionRate === null ? "None due yet" : `${report.overallCompletionRate}%`}</dd></div>
          <div><dt>Lessons planned</dt><dd>{report.totalLessons}</dd></div>
          <div><dt>Absences</dt><dd>{report.totalAbsences ?? "Not taken"}</dd></div>
        </dl>
        {report.savedLessonPlans?.length > 0 && <section className="home-panel" aria-labelledby="plans">
          <h2 id="plans">Saved lesson plans</h2>
          <ul className="staff-list">{report.savedLessonPlans.slice(0, 5).map((plan) => <li key={plan.id} className="home-row staff-row">
            <span><b>{plan.lessonTitle}</b><small>{[plan.subject && subjectLabel(plan.subject), plan.plannedDate && formatDate(`${plan.plannedDate}T00:00:00.000Z`), plan.bindingStatus === "bound" ? `On the ${plan.slotType === "timetable" ? "timetable" : "schedule"}` : "Not on the schedule yet"].filter(Boolean).join(" · ")}</small></span>
            {plan.contentId && <InteractiveButton href={`/teacher/lesson/${plan.contentId}`} aria-label={`Open ${plan.lessonTitle}`}>Open</InteractiveButton>}
          </li>)}</ul>
        </section>}
        {report.classes.length === 0 && <section className="home-panel"><p>No classes found for this week.</p></section>}
        {report.classes.map((cls) => <section key={cls.classId} className="home-panel" aria-labelledby={`class-${cls.classId}`}>
          <div><h2 id={`class-${cls.classId}`}>{cls.className}</h2><small>{cls.enrolledStudentCount === 1 ? "1 student" : `${cls.enrolledStudentCount} students`} · {cls.lessonCount === 1 ? "1 lesson" : `${cls.lessonCount} lessons`} · {cls.absencesThisWeek === null ? "Attendance not taken" : cls.absencesThisWeek === 1 ? "1 absence" : `${cls.absencesThisWeek} absences`}</small></div>
          <p>{cls.overview}</p>
          <p>{cls.assignmentsSummary}</p>
          <dl className="staff-counts w-full">
            <Rate label="Lessons finished" value={cls.lessonCompletionRate} none="No lesson due yet" />
            <Rate label="Work handed in" value={cls.assignmentSubmissionRate} none="No assignment due" />
            <div><dt>Average quiz score</dt><dd>{cls.averageQuizScore == null ? "No data" : `${cls.averageQuizScore}%`}</dd></div>
          </dl>
          <dl className="staff-answers md:grid-cols-2">
            {([["Hardest lesson", cls.weakestLessonTitle ?? "No quiz answers yet"], ["Topics to teach again", cls.weakTopicsSummary], ["Doing well", cls.topStudentsSummary], ["Finding it hard", cls.findingItHardSummary], ["Not started or away", cls.notStartedOrAwaySummary], ["For next week", cls.recommendedActionsSummary]] as const).map(([word, text]) => <div key={word}><dt>{word}</dt><dd>{text}</dd></div>)}
          </dl>
          {cls.recommendedNextWeekActions.length > 0 && <ul className="staff-list w-full">{cls.recommendedNextWeekActions.slice(0, 4).map((action) => <li key={action} className="py-3">{action}</li>)}</ul>}
        </section>)}
        <small>Made at {new Date(report.generatedAt).toLocaleTimeString("en-LR", { hour: "numeric", minute: "2-digit" })}</small>
      </div>}
    </div>
  );
}
