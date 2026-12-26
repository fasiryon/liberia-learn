"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type LeaderboardEntry = {
  studentId: string;
  firstName: string;
  score: number;
  lessonsCompleted: number;
  quizAvg: number;
  rank: number;
};

type LeaderboardData = {
  classId: string;
  weekStart: string;
  entries: LeaderboardEntry[];
  currentStudentId: string;
};

export default function LeaderboardPage({ params }: { params: { classId: string } }) {
  const [data, setData] = useState<LeaderboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [optingOut, setOptingOut] = useState(false);

  useEffect(() => {
    fetch(`/api/student/leaderboard/${params.classId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setData(d as LeaderboardData);
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, [params.classId]);

  async function handleOptOut() {
    if (!confirm("Take your name off the leaderboard? You can put it back later.")) return;
    setOptingOut(true);
    try {
      await fetch("/api/student/streak", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ optOut: true }),
      });
      window.location.href = "/student/today";
    } catch {
      setOptingOut(false);
    }
  }

  const weekLabel = data?.weekStart
    ? `Week of ${new Date(data.weekStart).toLocaleDateString("en-LR", { month: "short", day: "numeric" })}`
    : "This week";
  const me = (entry: LeaderboardEntry) => (entry.studentId === data?.currentStudentId ? true : undefined);

  return (
    <main className="home" aria-labelledby="board-heading">
      <header className="home-top"><h1 id="board-heading">Class Leaderboard</h1><p>{weekLabel}</p></header>
      {loading ? <p className="home-panel" role="status">Loading the leaderboard…</p>
        : error ? <p className="home-panel home-late" role="alert">{error}</p>
        : data && <>
          {data.entries.length === 0 ? <p className="home-panel">No leaderboard data yet for this week.</p> : <>
            <ol className="pages-podium">{data.entries.slice(0, 3).map((entry) => <li key={entry.studentId} data-me={me(entry)}>
              <span className="pages-place">{entry.rank}</span><b>{entry.firstName}{me(entry) ? " (you)" : ""}</b><small>{entry.score} points</small></li>)}</ol>
            <section className="home-panel" aria-label="Everyone in the class"><div className="pages-table" tabIndex={0} role="region" aria-label="Full table"><table>
              <thead><tr><th scope="col">Place</th><th scope="col" className="pages-name">Name</th><th scope="col">Lessons</th><th scope="col">Quiz average</th><th scope="col">Points</th></tr></thead>
              <tbody>{data.entries.map((entry) => <tr key={entry.studentId} data-me={me(entry)}>
                <td>{entry.rank}</td><th scope="row" className="pages-name">{entry.firstName}{me(entry) ? " (you)" : ""}</th><td>{entry.lessonsCompleted}</td><td>{entry.quizAvg}%</td><td><b>{entry.score}</b></td></tr>)}</tbody>
            </table></div></section></>}
          <div className="pages-links mt-4"><InteractiveButton onClick={handleOptOut} disabled={optingOut}>{optingOut ? "Taking your name off…" : "Take my name off the leaderboard"}</InteractiveButton></div>
        </>}
    </main>
  );
}
