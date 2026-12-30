"use client";

import { useEffect, useState } from "react";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type SubjectEntry = {
  subject: string;
  strandCount: number;
  masteredStrandCount: number;
  avgCurrentScore: number | null;
  avgGrowthDelta: number | null;
  dominantMasteryState: string | null;
  openInterventionChainCount: number;
  lastAssessedAt: string | null;
};

type Passport = {
  studentId: string;
  generatedAt: string;
  totalStrands: number;
  masteredStrands: number;
  overallMasteryPct: number | null;
  avgCurrentScore: number | null;
  subjects: SubjectEntry[];
  interventionSummary: { total: number; open: number; inProgress: number; closed: number };
  latestActivityAt: string | null;
  badges: Array<{
    id: string;
    label: string;
    category: string;
    earned: boolean;
    earnedAt: string | null;
    evidence: string[];
    criteria: string;
  }>;
  examReadiness: {
    readinessScore: number | null;
    strongSubjects: string[];
    weakSubjects: string[];
    recommendedPractice: string[];
    nextBestAction: { label: string; href: string; reason: string } | null;
  } | null;
  pathwayHooks: Array<{
    id: string;
    pathwayKey: string;
    label: string;
    readinessLevel: string;
    supportingBadges: string[];
    supportingSubjects: string[];
    gaps: string[];
    recommendedNextActions: string[];
    readinessTags: string[];
    skillSignals: string[];
  }>;
};

const LEVEL: Record<string, string> = { ready: "Ready to explore", developing: "Getting there", emerging: "Just starting" };
const STATE = (state: string) => { const words = state.replace(/_/g, " ").toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };

/** A score is stored from 0 to 1. */
const PERCENT = (score: number) => `${Math.round(Math.max(0, Math.min(1, score)) * 100)}%`;
/** Growth is the last score less the first one. Less than one point is no change. */
const GROWTH = (delta: number) => (Math.abs(delta) < 0.01 ? "About the same as" : delta > 0 ? "Higher than" : "Lower than") + " when you started";

function formatDate(iso: string | null): string {
  if (!iso) return "Not yet";
  return new Date(iso).toLocaleDateString("en-LR", { year: "numeric", month: "short", day: "numeric" });
}

export default function StudentPassportPage() {
  const [passport, setPassport] = useState<Passport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/student/passport")
      .then((res) => {
        if (res.status === 401 || res.status === 403) throw new Error("auth");
        if (!res.ok) throw new Error("fetch");
        return res.json();
      })
      .then(setPassport)
      .catch((e) => setError(e.message === "auth" ? "Sign in again to see your passport." : "Your passport could not be loaded. This does not mean it is empty. Try again."))
      .finally(() => setLoading(false));
  }, []);

  const top = <header className="home-top"><div><h1 id="passport-heading">My Learning Passport</h1>{passport && <p>Last activity: {formatDate(passport.latestActivityAt)}</p>}</div><InteractiveButton href="/student/progress">Back to Progress</InteractiveButton></header>;
  if (loading) return <main className="home" aria-labelledby="passport-heading">{top}<p role="status">Loading your passport…</p></main>;
  if (error || !passport) return <main className="home" aria-labelledby="passport-heading">{top}<div className="home-panel" role="alert"><p>{error ?? "No passport was found."}</p></div></main>;

  const earned = (passport.badges ?? []).filter((badge) => badge.earned), support = passport.interventionSummary, ready = passport.examReadiness;
  return (
    <main className="home" aria-labelledby="passport-heading">
      {top}
      <section aria-labelledby="passport-subjects">
        <h2 id="passport-subjects">My subjects</h2>
        <p><small>This is worked out from your answers. It is not a mark from your teacher.</small></p>
        {passport.subjects.length === 0 ? <div className="home-panel mt-3"><p>Nothing here yet. Your subjects appear when you answer questions in lessons and quizzes.</p></div>
          : <ul className="pages-list mt-3">{passport.subjects.map((s) => <li key={s.subject} className="pages-row">
            <SubjectPicture subject={s.subject} />
            <div><b>{subjectLabel(s.subject)}</b>
              <small>{s.masteredStrandCount} of {s.strandCount} topics mastered{s.dominantMasteryState ? ` · Most topics: ${STATE(s.dominantMasteryState)}` : ""}</small>
              <progress value={s.masteredStrandCount} max={Math.max(1, s.strandCount)} aria-label={`${subjectLabel(s.subject)}: topics mastered`} /></div>
            <small className="pages-marked">{[s.avgCurrentScore != null && `Average ${PERCENT(s.avgCurrentScore)}`, s.avgGrowthDelta != null && GROWTH(s.avgGrowthDelta), s.openInterventionChainCount > 0 && `Extra help: ${s.openInterventionChainCount}`, s.lastAssessedAt && `Last checked ${formatDate(s.lastAssessedAt)}`].filter(Boolean).join(" · ")}</small>
          </li>)}</ul>}
      </section>

      <div className="pages-wide">
        <section className="home-panel" aria-labelledby="passport-all"><h2 id="passport-all">All subjects together</h2>
          <dl className="pages-facts">
            <div><dt>Topics mastered</dt><dd>{passport.masteredStrands} of {passport.totalStrands}</dd></div>
            <div><dt>Share mastered</dt><dd>{passport.overallMasteryPct != null ? `${passport.overallMasteryPct}%` : "Not known yet"}</dd></div>
            <div><dt>Average score</dt><dd>{passport.avgCurrentScore != null ? PERCENT(passport.avgCurrentScore) : "Not known yet"}</dd></div>
            {support.total > 0 && <div><dt>Extra help</dt><dd>{[support.open > 0 && `${support.open} open`, support.inProgress > 0 && `${support.inProgress} going on`, support.closed > 0 && `${support.closed} finished`].filter(Boolean).join(", ") || support.total}</dd></div>}
          </dl></section>
        <section className="home-panel" aria-labelledby="passport-badges"><h2 id="passport-badges">Skill badges</h2>
          {earned.length === 0 ? <p>Badges appear here when your work meets what each badge asks for.</p>
            : <ul className="pages-stack">{earned.map((badge) => <li key={badge.id}><b>{badge.label}</b><small>{badge.criteria}{badge.earnedAt ? ` · ${formatDate(badge.earnedAt)}` : ""}</small></li>)}</ul>}</section>
        {ready && <section className="home-panel" aria-labelledby="passport-exams"><h2 id="passport-exams">Ready for exams</h2>
          <p className="home-count"><b>{ready.readinessScore != null ? `${Math.round(ready.readinessScore)}%` : "Not known yet"}</b></p>
          <p>{ready.nextBestAction?.reason ?? "This grows from your lessons, quizzes and exams."}</p>
          {ready.nextBestAction && <InteractiveButton href={ready.nextBestAction.href}>{ready.nextBestAction.label}</InteractiveButton>}</section>}
        {passport.pathwayHooks?.length > 0 && <section className="home-panel" aria-labelledby="passport-paths"><h2 id="passport-paths">Paths to explore</h2>
          <ul className="pages-stack">{passport.pathwayHooks.map((hook) => <li key={hook.id}><b>{hook.label}</b><small>{[LEVEL[hook.readinessLevel] ?? STATE(hook.readinessLevel), hook.skillSignals.join(", ")].filter(Boolean).join(" · ")}</small>
            {hook.recommendedNextActions[0] && <p>{hook.recommendedNextActions[0]}</p>}</li>)}</ul></section>}
      </div>
    </main>
  );
}
