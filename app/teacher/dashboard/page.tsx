"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { teacherWelcomeStorageKey } from "@/app/teacher/TeacherWelcomeGate";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { EventCalendar } from "@/components/EventCalendar";
import { GlobalSearch } from "@/components/GlobalSearch";
import { NotificationBell } from "@/components/NotificationBell";
import { DistrictRankWidget } from "@/components/league/DistrictRankWidget";
import { DownloadPackButton } from "@/components/packs/DownloadPackButton";
import { SubjectScene } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { WeeklyPlan } from "@/components/teacher/WeeklyPlan";
import { WeeklySentiment } from "@/components/teacher/WeeklySentiment";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { WaecTeacherPanel } from "@/components/waec/WaecPanels";
import { useVisibleInterval } from "@/lib/hooks/useVisibleInterval";
import { homeDay, SCHOOL_TIME, schoolClock, type HomeLesson, type HomePeriod, type HomeRow } from "@/lib/teacher/homeDay";
import { clockRange } from "@/lib/timetable/periodDisplay";
import "@/components/student/StudentHome.css";
import "@/components/staff/TeacherHome.css";

type Pupil = { studentId: string; name: string; profileHref: string };
type ClassReport = {
  classId: string; className: string; subject: string; studentCount: number; lessonCount: number; lessonsTaught: number; averageQuizScore: number | null;
  findingItHard: Array<Pupil & { averageQuizScore: number; attemptCount: number }>;
  notStartedOrAway: Array<Pupil & { daysSinceActivity: number | null }>;
};
type Dashboard = {
  assignmentsPendingGrading: number; labsPendingReview: number; classPerformance: ClassReport[]; classesWithoutLesson: string[]; attendanceMarkedToday: Record<string, number> | null; todayLessons: HomeLesson[];
  classes: Array<{ id: string; name: string; gradeLevel: number | null }>; teacherAlerts: unknown[]; teacherName: string | null; schoolCode: string | null; schoolName: string | null; schoolId: string | null;
};
/** `null` is "not known": still loading, or it could not be read. It is never shown as 0. */
type Read<T> = { data: T | null; failed: boolean };
const SHOWN = 4;
const PERIOD_STATE: Partial<Record<HomeRow["state"], string>> = { now: "Now", ended: "Ended" };
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const initials = (name: string) => name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

function useRead<T>(url: string, pick: (body: any) => T) {
  const [read, setRead] = useState<Read<T>>({ data: null, failed: false });
  const load = useCallback(async () => {
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("unavailable");
      const data = pick(await response.json());
      setRead({ data, failed: false });
    } catch { setRead((held) => ({ data: held.data, failed: true })); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each reader's address and shape never change
  }, [url]);
  return [read, load] as const;
}
function list<T>(value: unknown): T[] { if (!Array.isArray(value)) throw new Error("unexpected answer"); return value; }

function Fact({ value, one, many, href, tour, testId }: { value: number | null; one: string; many: string; href: string; tour?: string; testId?: string }) {
  return <li><Link href={href} data-tour={tour} data-testid={testId}><b data-unknown={value === null || undefined}>{value ?? "Not known"}</b>{value === 1 ? one : many}</Link></li>;
}
function Pupils({ rows }: { rows: Array<{ key: string; name: string; href: string; says: string }> }) {
  return <><ul className="home-list">{rows.slice(0, SHOWN).map((row) => <li key={row.key}><Link className="home-row" href={row.href}><span className="staff-face" aria-hidden="true">{initials(row.name)}</span><span><b>{row.name}</b><small>{row.says}</small></span></Link></li>)}</ul>
    {rows.length > SHOWN && <p>Showing {SHOWN} of {rows.length}.</p>}</>;
}

export default function TeacherHomePage() {
  const [home, loadHome] = useRead<Dashboard>("/api/teacher/dashboard", (body) => { list(body.classPerformance); list(body.todayLessons); return body; });
  const [timetable, loadTimetable] = useRead<HomePeriod[]>("/api/teacher/timetable/today", (body) => list(body.periods));
  const [messages, loadMessages] = useRead<number>("/api/guardian/messages", (body) => list<{ read: boolean; fromRole: string }>(body).filter((row) => !row.read && row.fromRole === "guardian").length);
  const [comments, loadComments] = useRead<number>("/api/teacher/report-cards", (body) => Number(body.draftWithoutComment ?? 0));
  const [copied, setCopied] = useState(false);
  const refresh = useCallback(() => { void loadHome(); void loadTimetable(); void loadMessages(); }, [loadHome, loadTimetable, loadMessages]);
  useVisibleInterval(refresh, 60000);
  useEffect(() => { if (!navigator.onLine) refresh(); void loadComments(); window.localStorage.setItem(teacherWelcomeStorageKey, "true"); }, [refresh, loadComments]);

  const data = home.data, now = new Date(), clock = schoolClock(now);
  const day = homeDay(timetable.data ?? [], data?.todayLessons ?? [], clock);
  const dayKnown = timetable.data !== null && data !== null;
  const report = (classId: string) => data?.classPerformance.find((row) => row.classId === classId);
  const main = day.main, mainClass = main && report(main.classId);
  // The register belongs to the class teacher, so another teacher's class says nothing about it here.
  const marks = data?.attendanceMarkedToday, markedHere = main ? marks?.[main.classId] ?? 0 : 0;
  const register = !main || !mainClass || marks === undefined ? null : marks === null ? "It is not known if attendance was taken." : markedHere === 0 ? "Attendance is not taken yet." : markedHere < mainClass.studentCount ? `Attendance: ${markedHere} marked, ${mainClass.studentCount - markedHere} not marked yet.` : "Attendance is taken.";
  const reports = data?.classPerformance ?? [];
  const hard = reports.flatMap((row) => row.findingItHard.map((pupil) => ({ key: `${row.classId}-${pupil.studentId}`, name: pupil.name, href: pupil.profileHref, average: pupil.averageQuizScore, says: `${pupil.averageQuizScore}% on average in ${plural(pupil.attemptCount, "quiz", "quizzes")} · ${row.className}` }))).sort((a, b) => a.average - b.average);
  const away = reports.flatMap((row) => row.notStartedOrAway.map((pupil) => ({ key: `${row.classId}-${pupil.studentId}`, name: pupil.name, href: pupil.profileHref, says: `${pupil.daysSinceActivity === null ? "Has not started any lesson yet" : `No work for ${plural(pupil.daysSinceActivity, "day")}`} · ${row.className}` })));
  const marked = reports.some((row) => row.averageQuizScore !== null);
  const hours = Math.floor(clock / 60);
  const waiting = (read: Read<unknown>, words: string) => <p role="status" className={read.failed ? "pdv2-error" : undefined}>{read.failed ? words : "Loading…"}</p>;
  const lessonLink = (lesson: HomeRow["lesson"]) => lesson?.contentId ? `/teacher/lesson/${encodeURIComponent(lesson.contentId)}` : null;
  const copyCode = () => navigator.clipboard.writeText(data!.schoolCode!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => undefined);

  return <div className="home" aria-busy={!data && !home.failed} data-testid={data ? "teacher-classes-loaded" : undefined}>
    <header className="home-top">
      <div><h1>{hours < 12 ? "Good morning" : hours < 17 ? "Good afternoon" : "Good evening"}{data?.teacherName ? `, ${data.teacherName}` : ""}</h1>
        <p>{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: SCHOOL_TIME })}{data?.schoolName ? ` · ${data.schoolName}` : ""}</p></div>
      <div className="staff-home-tools"><GlobalSearch audience="teacher" /><NotificationBell tactile /></div>
    </header>
    <AnnouncementBanner />
    <div role="status">{home.failed && <div className="home-unsent" data-problem><p>{data ? "This page could not be refreshed. It may be old." : "Your classes could not load. Nothing here is shown as zero."}</p><InteractiveButton onClick={refresh}>Try again</InteractiveButton></div>}</div>
    <div className="home-grid">
      <section className="pdv2-hero home-next" aria-labelledby="now-heading">
        <div className="home-next-words">
          <p>{main ? [main.state === "now" ? "Now" : "Next", clockRange([main.startTime, main.endTime].filter(Boolean).join("-")), main.className].filter(Boolean).join(" · ") : "Today"}</p>
          <h2 id="now-heading">{main ? main.lesson?.title ?? (main.subject ? subjectLabel(main.subject) : main.name) : timetable.data === null ? timetable.failed ? "Your timetable could not load" : "Loading your day…" : !day.rows.length ? "No classes on your timetable today" : day.rows.some((row) => row.state === "unknown") ? "Some of your periods have no time set" : "No more classes today"}</h2>
          {main && <p>{[mainClass && `${plural(mainClass.studentCount, "pupil")}.`, dayKnown && !main.lesson && "No lesson is set.", register].filter(Boolean).join(" ")}</p>}
          <div className="pdv2-hero-actions">
            {main && mainClass && <InteractiveButton primary href={`/teacher/attendance?classId=${encodeURIComponent(main.classId)}`}>{register === "Attendance is taken." ? "See attendance" : "Take attendance"}</InteractiveButton>}
            {main && lessonLink(main.lesson) ? <InteractiveButton href={lessonLink(main.lesson)!}>Open lesson</InteractiveButton> : <InteractiveButton href="/teacher/schedule">{main && dayKnown && !main.lesson ? "Set a lesson" : "Open my schedule"}</InteractiveButton>}
          </div>
        </div>
        <SubjectScene subject={main?.subject} />
      </section>

      <section className="home-panel staff-waiting" aria-labelledby="waiting-heading" data-tour="teacher-overview"><h2 id="waiting-heading">Waiting for you</h2>
        {!data && !home.failed ? waiting(home, "") : <ul className="staff-facts">
          <Fact value={data?.assignmentsPendingGrading ?? null} one="piece of work to mark" many="pieces of work to mark" href="/teacher/assignments/grading" tour="teacher-grading" />
          <Fact value={messages.data} one="new message from parents" many="new messages from parents" href="/teacher/messages" />
          {day.rows.length > 0 || !data ? <Fact value={dayKnown ? day.withoutLesson : null} one="class still to come today with no lesson" many="classes still to come today with no lesson" href="/teacher/schedule" />
            : <Fact value={data.classesWithoutLesson.length} one="class with no lesson today" many="classes with no lesson today" href="/teacher/schedule" />}
          {!!data?.labsPendingReview && <Fact value={data.labsPendingReview} one="piece of today's lab work to check" many="pieces of today's lab work to check" href="/teacher/labs" />}
          {!!data?.teacherAlerts?.length && <Fact value={data.teacherAlerts.length} one="alert to look at" many="alerts to look at" href="/teacher/alerts" testId="immediate-attention-panel" />}
          {!!comments.data && <Fact value={comments.data} one="report card waiting for your comment" many="report cards waiting for your comment" href="/teacher/report-cards" />}
        </ul>}
      </section>

      <div className="home-side">
        <section className="home-panel" aria-labelledby="today-heading" data-tour="teacher-planner"><h2 id="today-heading">Today</h2>
          {timetable.data === null ? waiting(timetable, "Your timetable could not load.") : !day.rows.length && !day.otherLessons.length ? <p>Nothing is on your timetable today.</p> : null}
          {day.rows.length > 0 && <ol className="home-list" aria-label="My periods today">{day.rows.map((row) => {
            const [from, until] = (clockRange([row.startTime, row.endTime].filter(Boolean).join("-") || null) ?? "").split(" – "), href = lessonLink(row.lesson);
            const body = <><span className="home-time">{from ? <><b>{from}</b>{until && <small>to {until}</small>}</> : <small>No time set</small>}</span>
              <span><b>{row.isBreak ? row.name : [row.subject && subjectLabel(row.subject), row.className].filter(Boolean).join(" · ") || row.name}</b>{!row.isBreak && <small>{row.lesson?.title ?? (dayKnown ? "No lesson set" : "Lesson not known")}</small>}</span>
              {!row.isBreak && PERIOD_STATE[row.state] && <small className="home-state">{PERIOD_STATE[row.state]}</small>}</>;
            return <li key={row.id} data-state={row.state === "now" ? "current" : undefined} data-break={row.isBreak || undefined}>{href ? <Link className="home-row" href={href}>{body}</Link> : <div className="home-row">{body}</div>}</li>;
          })}</ol>}
          {day.otherLessons.length > 0 && <><h3>{day.rows.length ? "Also planned for today" : "Lessons planned for today"}</h3><ul className="home-list">{day.otherLessons.map((lesson) => { const href = lessonLink(lesson), body = <span><b>{lesson.title}</b><small>{lesson.className}</small></span>; return <li key={lesson.id}>{href ? <Link className="home-row" href={href}>{body}</Link> : <div className="home-row">{body}</div>}</li>; })}</ul></>}
          <InteractiveButton href="/teacher/schedule">My schedule</InteractiveButton>
        </section>
        <section className="home-panel" aria-labelledby="classes-heading" data-tour="teacher-classes"><h2 id="classes-heading">My classes</h2>
          {!data ? waiting(home, "Your classes could not load.") : !reports.length ? <p>You have no classes yet. Your school gives them to you.</p> :
            <ul className="home-list">{reports.map((row) => <li key={row.classId}><Link className="home-row" href={`/teacher/students?classId=${encodeURIComponent(row.classId)}`}><span><b>{row.className}</b><small>{plural(row.studentCount, "pupil")} · {row.lessonCount ? `${row.lessonsTaught} of ${plural(row.lessonCount, "lesson")} so far marked as taught` : "no lesson due yet"}</small>{row.lessonCount > 0 && <progress className="staff-bar" value={row.lessonsTaught} max={row.lessonCount} aria-hidden="true" />}</span></Link></li>)}</ul>}
          <div data-tour="teacher-report"><InteractiveButton href="/teacher/weekly-report">Weekly report</InteractiveButton></div>
        </section>
      </div>

      <div className="home-main">
        <div className="staff-two">
          <section className="home-panel" aria-labelledby="hard-heading"><h2 id="hard-heading">Finding it hard</h2>
            {!data ? waiting(home, "This could not load.") : !marked ? <p>Not enough work yet.</p> : !hard.length ? <p>No pupil has a quiz average under 65%.</p> : <Pupils rows={hard} />}
            <InteractiveButton href="/teacher/students">See all pupils</InteractiveButton></section>
          <section className="home-panel" aria-labelledby="away-heading"><h2 id="away-heading">Not started or away</h2>
            {!data ? waiting(home, "This could not load.") : !reports.length ? <p>You have no classes yet.</p> : !away.length ? <p>Every pupil has done some work in the last week.</p> : <Pupils rows={away} />}</section>
        </div>
        <WaecTeacherPanel />
        <section className="home-more" aria-label="More for you">
          <DownloadPackButton classId={data?.classes?.[0]?.id} audience="teacher" />
          <details><summary>Plan my week</summary><div>{data ? <WeeklyPlan classes={data.classes} /> : waiting(home, "Your classes could not load.")}</div></details>
          <details><summary>School calendar</summary><div><EventCalendar role="TEACHER" compact /></div></details>
          {data?.schoolId && <details><summary>My school in the district</summary><div><DistrictRankWidget schoolId={data.schoolId} /></div></details>}
          {data?.schoolCode && <details><summary>School sign-up code</summary><div><p className="staff-code">{data.schoolCode}</p><p>Pupils and parents use this code to join your school.</p>
            <div className="staff-home-tools"><InteractiveButton onClick={() => void copyCode()}>{copied ? "Copied" : "Copy code"}</InteractiveButton><InteractiveButton href={`/register/student?code=${encodeURIComponent(data.schoolCode)}`}>Open the sign-up page</InteractiveButton></div></div></details>}
          <WeeklySentiment />
        </section>
      </div>
    </div>
  </div>;
}
