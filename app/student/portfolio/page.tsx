"use client";

import { useEffect, useState, useCallback } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type PortfolioData = {
  firstName: string;
  fullName: string | null;
  gradeLevel: number | null;
  schoolName: string | null;
  lessonsCompleted: number;
  quizAverage: number | null;
  certificatesEarned: number;
  badgesEarned: number;
  labSessions: number;
  dayStreak: number;
  subjectsStudied: string[];
  badges: { key: string; title: string }[];
  certificates: { id: string; type: string; awardedAt: string; certificateCode: string; canvaUrl: string | null }[];
  capstoneProjects: { id: string; title: string; status: string; submittedAt: string | null }[];
};

const STATUS: Record<string, string> = { DRAFT: "Draft", SUBMITTED: "Waiting for a teacher", APPROVED: "Approved", REJECTED: "Needs changes" };

export default function StudentPortfolioPage() {
  const [data, setData] = useState<PortfolioData | null>(null);
  const [loading, setLoading] = useState(true);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [transcriptUrl, setTranscriptUrl] = useState<string | null>(null);

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/student/portfolio", { cache: "no-store" });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPortfolio();
  }, [loadPortfolio]);

  async function handleShare() {
    setSharing(true);
    try {
      const res = await fetch("/api/student/portfolio/share", { method: "POST" });
      if (res.ok) {
        const { shareUrl: url } = await res.json();
        setShareUrl(url);
      }
    } finally {
      setSharing(false);
    }
  }

  async function handleCopy() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl).catch(() => null);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleGenerateTranscript() {
    setGenerating(true);
    try {
      const res = await fetch("/api/student/portfolio/generate", { method: "POST" });
      if (res.ok) {
        const d = await res.json();
        setTranscriptUrl(d.blobUrl ?? `/credential/${d.verifyToken}`);
      }
    } finally {
      setGenerating(false);
    }
  }

  if (!data) return <main className="home"><p className={`home-panel${loading ? "" : " home-late"}`} role={loading ? "status" : "alert"}>{loading ? "Loading your portfolio…" : "Could not load portfolio."}</p></main>;

  const facts: Array<[string, string | number]> = [["Lessons", data.lessonsCompleted], ["Quiz average", data.quizAverage != null ? `${Math.round(data.quizAverage * 100)}%` : "None yet"],
    ["Certificates", data.certificatesEarned], ["Badges", data.badgesEarned], ["Lab sessions", data.labSessions], ["Days in a row", data.dayStreak]];
  return (
    <main className="home" aria-labelledby="portfolio-heading">
      <header className="home-top"><div><h1 id="portfolio-heading">{data.fullName ?? data.firstName}</h1><p>{[data.gradeLevel && `Grade ${data.gradeLevel}`, data.schoolName].filter(Boolean).join(", ")}</p></div>
        <InteractiveButton href="/student/capstone">My project</InteractiveButton></header>
      <div className="pages-stack">
        <section className="home-panel" aria-label="My learning so far"><dl className="pages-facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl></section>
        <section className="home-panel" aria-labelledby="portfolio-share"><h2 id="portfolio-share">Share my work</h2>
          {shareUrl && <p className="pages-note">{shareUrl}</p>}
          <div className="pages-links">
            {shareUrl ? <InteractiveButton onClick={handleCopy}>{copied ? "Copied" : "Copy the link"}</InteractiveButton>
              : <InteractiveButton primary onClick={handleShare} disabled={sharing}>{sharing ? "Making the link…" : "Share Portfolio"}</InteractiveButton>}
            {transcriptUrl ? <a className="pdv2-action" href={transcriptUrl} target="_blank" rel="noreferrer">Open my learning record</a>
              : <InteractiveButton onClick={handleGenerateTranscript} disabled={generating}>{generating ? "Making your learning record…" : "Download my learning record"}</InteractiveButton>}
          </div>
          <small>The learning record shows your work on LiberiaLearn. It is not a school transcript. Its QR code can be checked for one year.</small></section>
        {data.badges.length > 0 && <section className="home-panel" aria-labelledby="portfolio-badges"><h2 id="portfolio-badges">Badges</h2><ul className="pages-links">{data.badges.map((b) => <li key={b.key} className="pages-note pages-tag">{b.title}</li>)}</ul></section>}
        {data.subjectsStudied.length > 0 && <section className="home-panel" aria-labelledby="portfolio-subjects"><h2 id="portfolio-subjects">Subjects</h2><ul className="pages-links">{data.subjectsStudied.map((s) => <li key={s} className="pages-note pages-tag">{subjectLabel(s)}</li>)}</ul></section>}
        {data.certificates.length > 0 && <section className="home-panel" aria-labelledby="portfolio-certificates"><h2 id="portfolio-certificates">Certificates</h2><ul className="home-list">{data.certificates.map((c) => <li key={c.id} className="pages-note pages-top">
          <div><b>{subjectLabel(c.type)}</b><small>{new Date(c.awardedAt).toLocaleDateString("en-LR", { year: "numeric", month: "long", day: "numeric" })}</small></div>
          {c.canvaUrl && <a className="pdv2-action" href={c.canvaUrl} target="_blank" rel="noreferrer">Download</a>}</li>)}</ul></section>}
        {data.capstoneProjects.length > 0 && <section className="home-panel" aria-labelledby="portfolio-projects"><h2 id="portfolio-projects">Projects</h2><ul className="home-list">{data.capstoneProjects.map((p) => <li key={p.id} className="pages-note pages-top"><b>{p.title}</b><span>{STATUS[p.status] ?? p.status}</span></li>)}</ul></section>}
      </div>
    </main>
  );
}
