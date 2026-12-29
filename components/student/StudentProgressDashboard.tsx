"use client";

import { useEffect, useState } from "react";
import { MasteryBadge } from "@/components/adaptive/MasteryBadge";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { SubjectPicture } from "./SubjectPicture";
import { subjectLabel } from "./classes/classesPresentation";
import "./StudentHome.css";
import "./StudentPages.css";

type SubjectProgressSummary = {
  subject: string;
  label: string;
  completedLessons: number;
  totalLessons: number;
  completionPercent: number;
  latestDerivedScore: number | null;
  latestMasteryState: string | null;
};

type ProgressActivity = {
  id: string;
  type: "lesson_completed" | "quiz_submitted" | "certificate_awarded";
  title: string;
  subject: string;
  occurredAt: string;
  scorePercent?: number | null;
};

type ConceptMastery = {
  conceptKey: string;
  label: string;
  masteryPercent: number;
  confidenceTier: "low" | "medium" | "high";
  evidenceCount: number;
};

type SubjectMastery = {
  subject: string;
  label: string;
  masteryPercent: number;
  confidenceTier: "low" | "medium" | "high";
  evidenceCount: number;
  completedLessons: number;
  totalLessons: number;
  latestQuizScorePercent: number | null;
  weakConcepts: ConceptMastery[];
};

type WeaknessSignal = {
  type:
    | "repeated_low_performance"
    | "incomplete_learning_loop"
    | "concept_weakness"
    | "overdue_review";
  subject: string;
  label: string;
  severity: "low" | "medium" | "high";
  reason: string;
  evidenceCount: number;
  href: string | null;
};

type RecommendedNextAction = {
  type:
    | "continue_current_lesson"
    | "review_weak_lesson"
    | "retry_quiz"
    | "recommended_next_lesson";
  label: string;
  reason: string;
  href: string;
  priority: number;
};

type StudentLearningIntelligence = {
  generatedAt: string;
  masteryBySubject: SubjectMastery[];
  weaknesses: WeaknessSignal[];
  recommendedNextActions: RecommendedNextAction[];
};

type StudentProgressSummary = {
  totalLessonsCompleted: number;
  totalLessonsAssigned: number;
  averageQuizScorePercent: number;
  currentStreakDays: number;
  overallCurriculumCompletionPercent: number;
  subjectProgress: SubjectProgressSummary[];
  recentActivity: ProgressActivity[];
  learningIntelligence: StudentLearningIntelligence;
  badges: Array<{
    id: string;
    label: string;
    earned: boolean;
    earnedAt: string | null;
    criteria: string;
    evidence: string[];
  }>;
  examReadiness: {
    readinessScore: number | null;
    weakSubjects: string[];
    strongSubjects: string[];
    nextBestAction: { label: string; href: string; reason: string } | null;
  } | null;
};

const EMPTY_SUMMARY: StudentProgressSummary = {
  totalLessonsCompleted: 0,
  totalLessonsAssigned: 0,
  averageQuizScorePercent: 0,
  currentStreakDays: 0,
  overallCurriculumCompletionPercent: 0,
  subjectProgress: [],
  recentActivity: [],
  badges: [],
  examReadiness: null,
  learningIntelligence: {
    generatedAt: "",
    masteryBySubject: [],
    weaknesses: [],
    recommendedNextActions: [],
  },
};

function activityLabel(type: ProgressActivity["type"]) {
  switch (type) {
    case "lesson_completed":
      return "Lesson";
    case "quiz_submitted":
      return "Quiz";
    case "certificate_awarded":
      return "Certificate";
    default:
      return "Activity";
  }
}

type MarkedWork = { subject: string; submission: { score: number | null } | null };

type AdaptiveMasteryRow = {
  skillKey: string;
  score: number;
  consecutiveCorrect: number;
  masteredAt: string | null;
};

export default function StudentProgressDashboard() {
  const [summary, setSummary] = useState<StudentProgressSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adaptiveMastery, setAdaptiveMastery] = useState<AdaptiveMasteryRow[]>([]);
  // A failed read is "unknown", never an empty or zero mastery record.
  const [adaptiveState, setAdaptiveState] = useState<"loading" | "ready" | "error">("loading");

  // NR-14B: Load adaptive mastery records
  useEffect(() => {
    fetch("/api/adaptive/mastery", { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (!r.ok || !Array.isArray(data?.records)) throw new Error("unavailable");
        setAdaptiveMastery(data.records);
        setAdaptiveState("ready");
      })
      .catch(() => setAdaptiveState("error"));
  }, []);

  // The subject of each piece of work that a teacher has marked. The route sends a score only when a teacher gave it.
  const [marked, setMarked] = useState<string[] | null>(null);
  const [marksState, setMarksState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    fetch("/api/student/assignments", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(data?.assignments)) throw new Error("unavailable");
        const work: MarkedWork[] = [...data.assignments, ...(Array.isArray(data.homework) ? data.homework : [])];
        setMarked(work.filter((item) => typeof item?.submission?.score === "number").map((item) => item.subject));
        setMarksState("ready");
      })
      .catch(() => setMarksState("error"));
  }, []);

  useEffect(() => {
    fetch("/api/student/progress", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(data?.error ?? "Failed to load progress.");
        }

        setSummary({
          ...EMPTY_SUMMARY,
          ...data,
          subjectProgress: Array.isArray(data?.subjectProgress) ? data.subjectProgress : [],
          recentActivity: Array.isArray(data?.recentActivity) ? data.recentActivity : [],
          badges: Array.isArray(data?.badges) ? data.badges : [],
          examReadiness: data?.examReadiness ?? null,
          learningIntelligence: {
            ...EMPTY_SUMMARY.learningIntelligence,
            ...(data?.learningIntelligence ?? {}),
            masteryBySubject: Array.isArray(data?.learningIntelligence?.masteryBySubject)
              ? data.learningIntelligence.masteryBySubject
              : [],
            weaknesses: Array.isArray(data?.learningIntelligence?.weaknesses)
              ? data.learningIntelligence.weaknesses
              : [],
            recommendedNextActions: Array.isArray(
              data?.learningIntelligence?.recommendedNextActions
            )
              ? data.learningIntelligence.recommendedNextActions
              : [],
          },
        });
      })
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false));
  }, []);

  const intelligence = summary.learningIntelligence;
  const nextActions = intelligence.recommendedNextActions.slice().sort((a, b) => a.priority - b.priority);
  const earnedBadges = summary.badges.filter((badge) => badge.earned);
  // One row for each subject with lessons or marked work. The two facts are never added together.
  const marks = new Map<string, number>();
  for (const work of marked ?? []) marks.set(work, (marks.get(work) ?? 0) + 1);
  const subjects = [...summary.subjectProgress.map(({ subject, label, completedLessons, totalLessons }) => ({ subject, label: label || subject, completedLessons, totalLessons })),
    ...[...marks.keys()].filter((subject) => !summary.subjectProgress.some((row) => row.subject === subject)).map((subject) => ({ subject, label: subject, completedLessons: 0, totalLessons: 0 }))];
  const hasQuiz = summary.recentActivity.some((activity) => activity.type === "quiz_submitted") || summary.averageQuizScorePercent > 0;
  const next = summary.examReadiness?.nextBestAction;

  return (
    <main className="home" aria-labelledby="progress-heading">
      <header className="home-top"><div><h1 id="progress-heading">My progress</h1><p>Finishing a lesson and learning it are different, so both are shown.</p></div></header>

      {loading && <p role="status">Loading your progress…</p>}
      {error && <div className="home-panel" role="alert"><h2>Your progress could not load</h2><p>{error} This does not mean you have no progress. Your records below are still available.</p>
        <InteractiveButton onClick={() => window.location.reload()}>Try again</InteractiveButton></div>}

      {!loading && !error && <>
        {subjects.length === 0 ? <div className="home-panel"><p>Your subjects will show here when you have lessons.</p><InteractiveButton href="/student/learn">Go to Learn</InteractiveButton></div>
          : <ul className="pages-list" aria-label="My subjects">{subjects.map((row) => {
            const count = marks.get(row.subject) ?? 0;
            return <li key={row.subject} className="pages-row" data-subject={row.subject}><SubjectPicture subject={row.subject} />
              <div><b>{subjectLabel(row.label)}</b><small>{row.totalLessons > 0 ? `${row.completedLessons} of ${row.totalLessons} lessons finished` : "No lessons set yet"}</small>
                {row.totalLessons > 0 && <progress value={row.completedLessons} max={row.totalLessons} aria-label={`${subjectLabel(row.label)}: ${row.completedLessons} of ${row.totalLessons} lessons finished`} />}</div>
              <p className="pages-marked">{marksState === "loading" ? "Checking your marked work…" : marksState === "error" ? "Marked work is not known right now" : count === 0 ? "Nothing marked yet" : `Your teacher has marked ${count} ${count === 1 ? "piece" : "pieces"} of work`}</p></li>;
          })}</ul>}

        <div className="pages-wide">
          <section className="home-panel" aria-labelledby="progress-next"><h2 id="progress-next">What to do next</h2>
            {nextActions.length === 0 ? <><p>Nothing is suggested right now. Home shows your lessons and work.</p><InteractiveButton href="/student/today">Go to Home</InteractiveButton></>
              : <ul className="home-list">{nextActions.slice(0, 4).map((action, index) => <li key={`${action.type}-${action.href}`}><div className="home-row"><span><b>{action.label}</b><small>{action.reason}</small></span>
                <InteractiveButton primary={index === 0} href={action.href} aria-label={`Open: ${action.label}`}>Open</InteractiveButton></div></li>)}</ul>}
          </section>

          <section className="home-panel" aria-labelledby="progress-skills"><h2 id="progress-skills">What my practice shows</h2>
            <p><small>This is worked out from your answers. It is not a mark from your teacher.</small></p>
            {intelligence.masteryBySubject.length === 0 ? <p>Nothing yet. Finish a lesson or some practice first.</p>
              : <dl className="pages-facts">{intelligence.masteryBySubject.map((subject) => <div key={subject.subject}><dt>{subject.label}<small>{subject.evidenceCount > 0 ? `From ${subject.evidenceCount} answer${subject.evidenceCount === 1 ? "" : "s"} or check${subject.evidenceCount === 1 ? "" : "s"}` : "Finish a lesson or a quiz to see this"}{subject.weakConcepts.length > 0 ? ` · Practise more: ${subject.weakConcepts.map((concept) => concept.label).join(", ")}` : ""}</small></dt><dd>{subject.evidenceCount > 0 ? `${subject.masteryPercent}%` : "No answers yet"}</dd></div>)}</dl>}
            {intelligence.weaknesses.length > 0 && <><h3>Look at these again</h3><ul className="home-list">{intelligence.weaknesses.map((weakness) => <li key={`${weakness.type}-${weakness.label}`}><div className="home-row"><span><b>{weakness.label}</b><small>{weakness.reason}</small></span>
              {weakness.href && <InteractiveButton href={weakness.href} aria-label={`Review: ${weakness.label}`}>Review</InteractiveButton>}</div></li>)}</ul></>}
            <h3>Practice by unit</h3>
            {adaptiveState === "loading" ? <p role="status">Loading practice results…</p>
              : adaptiveState === "error" ? <div><p><b>Practice results unknown</b></p><p><small>They could not load just now. This is not a score of zero.</small></p></div>
              : adaptiveMastery.length === 0 ? <p>No practice results yet.</p>
              : <ul className="pages-links">{adaptiveMastery.slice(0, 12).map((row) => {
                // skillKey format: SUBJECT:GN:unitId; show subject and grade only
                const [subject = "", grade = ""] = row.skillKey.split(":");
                return <li key={row.skillKey} className="flex items-center gap-2" title={row.skillKey}><MasteryBadge score={row.score} mastered={row.masteredAt !== null} masteredAt={row.masteredAt} size="sm" /><span>{subjectLabel(subject)}{grade ? `, Grade ${grade.replace("G", "")}` : ""}</span></li>;
              })}</ul>}
          </section>

          <section className="home-panel" aria-labelledby="progress-coursework"><h2 id="progress-coursework">My schoolwork</h2>
            <dl className="pages-facts">
              <div><dt>Lessons finished</dt><dd>{summary.totalLessonsAssigned > 0 ? `${summary.totalLessonsCompleted} of ${summary.totalLessonsAssigned}` : "No lessons set yet"}</dd></div>
              <div><dt>Average in lesson quizzes</dt><dd>{hasQuiz ? `${summary.averageQuizScorePercent}%` : "No quizzes yet"}</dd></div>
              <div><dt>Days active in a row</dt><dd>{summary.currentStreakDays}</dd></div>
              <div><dt>Ready for exams</dt><dd>{summary.examReadiness?.readinessScore != null ? `${Math.round(summary.examReadiness.readinessScore)}%` : "Not enough data"}</dd></div>
            </dl>
            {next && <InteractiveButton href={next.href}>{next.label}</InteractiveButton>}
          </section>

          <section className="home-panel" aria-labelledby="progress-recent"><h2 id="progress-recent">What I did lately</h2>
            {summary.recentActivity.length === 0 ? <p>Nothing yet.</p>
              : <dl className="pages-facts">{summary.recentActivity.map((activity) => <div key={activity.id}><dt>{activity.title}<small>{activityLabel(activity.type)} · {subjectLabel(activity.subject)}{activity.scorePercent != null ? ` · ${activity.scorePercent}%` : ""}</small></dt><dd>{new Date(activity.occurredAt).toLocaleDateString("en-LR", { day: "numeric", month: "short" })}</dd></div>)}</dl>}
            {earnedBadges.length > 0 && <ul className="pages-links" aria-label="Badges I earned">{earnedBadges.map((badge) => <li key={badge.id} title={badge.criteria}><b>{badge.label}</b></li>)}</ul>}
          </section>
        </div>
      </>}

      <section className="home-panel mt-6" aria-labelledby="progress-records"><h2 id="progress-records">My records</h2>
        <p><small>These come from your school and are kept apart from practice.</small></p>
        <div className="pages-links">{RECORDS.map(([label, href]) => <InteractiveButton key={href} href={href}>{label}</InteractiveButton>)}</div>
      </section>
    </main>
  );
}

const RECORDS = [["Report cards", "/student/report-cards"], ["Transcript", "/student/transcript"], ["Certificates", "/student/certificates"], ["Certifications", "/student/certifications"], ["Portfolio", "/student/portfolio"], ["Passport", "/student/passport"], ["Leaderboard", "/student/leaderboard"]] as const;
