"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import type { ClassPupil, ClassWithPupils } from "@/lib/teacher/classPupils";
import "@/components/student/StudentHome.css";
import "@/components/staff/TeacherClasses.css";

const count = (number: number, one: string, many: string) => `${number} ${number === 1 ? one : many}`;
const results = (row: ClassPupil) => [
  `${count(row.lessonsFinished, "lesson", "lessons")} finished`,
  row.lastQuiz === null ? "No quiz yet" : `${row.lastQuiz}% on the last quiz, ${row.quizAverage}% on average`,
].join(" · ");
const awayWords = (days: number | null) => (days === null ? "Not started" : `No work for ${count(days, "day", "days")}`);

export default function TeacherClassesPage() {
  const [classes, setClasses] = useState<ClassWithPupils[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/teacher/students", { cache: "no-store" });
      const data = res.ok ? await res.json() : null;
      if (!Array.isArray(data?.classes)) throw new Error("unavailable");
      setClasses(data.classes); setFailed(false);
    } catch { setFailed(true); }
  }, []);
  useEffect(() => { setChosen(new URLSearchParams(window.location.search).get("classId")); void load(); }, [load]);

  const open = classes?.find((row) => row.id === chosen) ?? classes?.[0];
  const wanted = search.trim().toLowerCase();
  const pupils = (open?.pupils ?? []).filter((row) => !wanted || row.name.toLowerCase().includes(wanted));
  const choose = (id: string) => { setChosen(id); setSearch(""); window.history.replaceState(null, "", `?classId=${encodeURIComponent(id)}`); };

  return <div className="home classes" aria-busy={!classes && !failed}>
    <header className="home-top"><div><h1>{open ? open.name : "Classes"}</h1>{open && <p>{subjectLabel(open.subject)} · {count(open.pupils.length, "pupil", "pupils")}</p>}</div>
      {open && <div className="classes-actions"><InteractiveButton primary href={`/teacher/attendance?classId=${encodeURIComponent(open.id)}`}>Take attendance</InteractiveButton><InteractiveButton href="/teacher/messages">Message parents</InteractiveButton><InteractiveButton href={`/teacher/class/${encodeURIComponent(open.id)}/review`}>Look at their work</InteractiveButton></div>}</header>
    {failed && <div className="home-unsent" data-problem role="alert"><p>Your classes could not load.</p><InteractiveButton onClick={() => { setFailed(false); void load(); }}>Try again</InteractiveButton></div>}
    {!classes ? !failed && <p role="status">Loading your classes…</p> : !open ? <p>Your school has not given you a class yet. Please ask your administrator.</p> : <>
      {classes.length > 1 && <nav className="classes-choose" aria-label="Choose a class">{classes.map((row) => <InteractiveButton key={row.id} aria-pressed={row.id === open.id} onClick={() => choose(row.id)}>{row.name}</InteractiveButton>)}</nav>}
      <section className="home-panel" aria-labelledby="pupils"><h2 id="pupils">Pupils</h2>
        {open.pupils.length === 0 ? <p>No pupils are in this class yet. Your administrator adds them.</p> : <>
          {open.pupils.length > 10 && <label>Find a pupil<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>}
          {pupils.length === 0 ? <p role="status">No pupil in this class has that name.</p> : <ul>{pupils.map((row) => <li key={row.studentId}><Link className="home-row" href={`/teacher/students/${encodeURIComponent(row.studentId)}`}>
            <span><b>{row.name}</b><small>{results(row)}</small></span>
            {(row.findingItHard || row.away) && <span className="classes-tags">{row.findingItHard && <span className="classes-tag" data-hard>Finding it hard</span>}{row.away && <span className="classes-tag">{awayWords(row.away.days)}</span>}</span>}</Link></li>)}</ul>}
          <p><small>&ldquo;Finding it hard&rdquo; means below 65% on average in lesson quizzes. &ldquo;No work&rdquo; means no lesson or quiz for 7 days or more.</small></p></>}
      </section></>}
  </div>;
}
