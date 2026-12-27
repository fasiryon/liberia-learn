"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type Certification = {
  id: string;
  examTitle: string;
  subject: string;
  grade: number;
  score: number;
  issuedAt: string;
  certCode: string;
};

export default function StudentCertificationsClient() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [certifications, setCertifications] = useState<Certification[]>([]);

  useEffect(() => {
    fetch("/api/student/certifications", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Failed to load certifications");
        setCertifications(data.certifications ?? []);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="home" aria-labelledby="certifications-heading">
      <header className="home-top print:hidden"><h1 id="certifications-heading">My Certifications</h1></header>
      {loading ? <p className="home-panel" role="status">Loading your certifications…</p>
        : error ? <p className="home-panel home-late" role="alert">{error}</p>
        : certifications.length === 0 ? <p className="home-panel">No certifications yet. Pass an exam to earn your first certificate.</p>
        : <ul className="pages-cards">{certifications.map((certification) => <li key={certification.id} className="pages-certificate">
          <p><b>Certificate</b></p><h2>{certification.examTitle}</h2>
          <dl className="pages-facts">
            <div><dt>Subject</dt><dd>{subjectLabel(certification.subject)}</dd></div><div><dt>Grade</dt><dd>{certification.grade}</dd></div>
            <div><dt>Score</dt><dd>{Math.round(certification.score * 100)}%</dd></div>
            <div><dt>Date issued</dt><dd>{new Date(certification.issuedAt).toLocaleDateString("en-LR", { year: "numeric", month: "long", day: "numeric" })}</dd></div>
            <div><dt>Code</dt><dd>{certification.certCode}</dd></div>
          </dl>
          <div className="pages-links print:hidden"><InteractiveButton onClick={() => window.print()}>Print Certificate</InteractiveButton></div></li>)}</ul>}
    </main>
  );
}
