"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type ExamItem = {
  id: string;
  title: string;
  subject: string;
  grade: number;
  questionCount: number;
  timeLimit: number;
};

type ExamReadiness = {
  readinessScore: number | null;
  strongSubjects: string[];
  weakSubjects: string[];
  recommendedPractice: string[];
  nextBestAction: { label: string; href: string; reason: string } | null;
};

export default function StudentExamsClient() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [readiness, setReadiness] = useState<ExamReadiness | null>(null);

  useEffect(() => {
    fetch("/api/student/exams", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load exams");
        setExams(data.exams ?? []);
        setReadiness(data.readiness ?? null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="home" aria-labelledby="exams-heading">
      <header className="home-top"><h1 id="exams-heading">My Exams</h1><p>Published exams available for your grade.</p></header>
      {loading ? <p className="home-panel" role="status">Loading exams…</p>
        : error ? <p className="home-panel home-late" role="alert">{error}</p>
        : <div className="pages-stack">
          {readiness && <section className="home-panel" aria-labelledby="exams-ready"><h2 id="exams-ready">Exam readiness</h2>
            <p className="home-count"><b>{readiness.readinessScore != null ? `${Math.round(readiness.readinessScore)}%` : "Not known yet"}</b></p>
            <p>{readiness.nextBestAction?.reason ?? "Readiness is based on mastery, lessons, quizzes, and exam attempts."}</p>
            {readiness.nextBestAction && <InteractiveButton href={readiness.nextBestAction.href}>{readiness.nextBestAction.label}</InteractiveButton>}</section>}
          {exams.length === 0 ? <p className="home-panel">No published exams are available yet.</p>
            : <ul className="pages-cards">{exams.map((exam) => <li key={exam.id} className="home-panel">
              <SubjectPicture subject={exam.subject} /><h2>{exam.title}</h2>
              <dl className="pages-facts"><div><dt>Subject</dt><dd>{subjectLabel(exam.subject)}</dd></div><div><dt>Grade</dt><dd>{exam.grade}</dd></div><div><dt>Questions</dt><dd>{exam.questionCount}</dd></div><div><dt>Time</dt><dd>{exam.timeLimit} minutes</dd></div></dl>
              <InteractiveButton primary href={`/student/exams/${exam.id}`}>Start Exam</InteractiveButton></li>)}</ul>}
        </div>}
    </main>
  );
}
