"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { useStudentIdentity } from "./StudentShellV2";
import { SubjectPicture, SubjectScene } from "./SubjectPicture";
import "./StudentHome.css";
import { nextActionDisplay, studentTarget, dueText, workHref, type AssignedWork, type GovernedAction, type ReadState, type TodayData } from "@/lib/learner-experience/todayPresentation";
import { clockRange, describePeriod } from "@/lib/timetable/periodDisplay";
import { subjectLabel } from "./classes/classesPresentation";
import { isLessonCached } from "@/lib/lesson-offline-cache";
import { getQueue, subscribeToQueueChanges } from "@/lib/offline-queue";
import { useVisibleInterval } from "@/lib/hooks/useVisibleInterval";
import { LiveSessionBanner } from "@/components/LiveSessionBanner";
import { liveClassOn } from "@/lib/meetings/liveClass";
import { AnnouncementBanner } from "@/components/AnnouncementBanner";
import { NotificationBell } from "@/components/NotificationBell";

function useRead<T>(url: string, valid: (data: any) => boolean) {
  const [value, setValue] = useState<ReadState<T>>({ state: "loading", data: null });
  const current = useRef<AbortController | null>(null);
  const validator = useRef(valid); validator.current = valid;
  const load = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController(); current.current = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to load your work." : response.status === 403 || response.status === 404 || response.status === 409 ? "This activity is unavailable or has changed. Refresh or ask your teacher." : "The service could not load your work. Try again.");
      const data: unknown = await response.json();
      if (!validator.current(data)) throw new Error("Some learning information is unavailable. Try again.");
      if (current.current === controller) setValue({ state: "ready", data: data as T });
    } catch (cause) {
      if (current.current === controller) setValue((previous) => ({ state: "error", data: previous.data, error: cause instanceof SyntaxError ? "Some learning information could not load. Try again." : cause instanceof Error && cause.name !== "AbortError" ? cause.message : "The connection took too long. Try again." }));
    } finally { clearTimeout(timeout); }
  }, [url]);
  useEffect(() => { return () => { current.current?.abort(); current.current = null; }; }, [load]);
  return [value, load] as const;
}

/** Says a lesson is saved on this device, or, without a connection, that it is not known to be. */
function SavedState({ contentId, href, offline }: { contentId: string; href: string; offline: boolean }) {
  const identity = useStudentIdentity();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let live = true;
    if (!identity.userId || !identity.schoolId || !href.startsWith("/student/lesson/")) { setSaved(false); return; }
    const check = () => void isLessonCached(contentId, { userId: identity.userId, schoolId: identity.schoolId }).then((found) => { if (live) setSaved(found); }).catch(() => { if (live) setSaved(false); });
    check(); window.addEventListener("focus", check); const timer = setInterval(check, 30000);
    return () => { live = false; clearInterval(timer); window.removeEventListener("focus", check); };
  }, [contentId, href, identity.userId, identity.schoolId]);
  if (!saved && !offline) return null;
  return <small className="home-saved">{saved ? "Saved on this device" : "Needs a connection"}</small>;
}

const SCHOOL_TIME = "Africa/Monrovia";
/** Monday to Friday of this school week; at the weekend, of the coming one. */
function schoolWeek(now: Date) {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone: SCHOOL_TIME }).format(now).split("-").map(Number);
  const today = new Date(Date.UTC(year, month - 1, day));
  const weekday = today.getUTCDay();
  const monday = today.getTime() + (weekday === 6 ? 2 : 1 - weekday) * 86400000;
  return [0, 1, 2, 3, 4].map((offset) => {
    const date = new Date(monday + offset * 86400000);
    return { key: date.toISOString(), name: date.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }), number: date.getUTCDate(), isToday: date.getTime() === today.getTime() };
  });
}

export function TodayV2() {
  const identity = useStudentIdentity();
  const [today, reloadToday] = useRead<TodayData>("/api/student/today", validToday);
  const [governed, reloadGoverned] = useRead<GovernedAction>("/api/student/learning-authority/next-action", (d) => d && typeof d.available === "boolean" && (!d.available || (typeof d.decisionId === "string" && typeof d.action?.reason === "string" && (!d.conceptLabel || typeof d.conceptLabel === "string") && ["DIAGNOSTIC", "PRACTICE"].includes(d.action.kind))));
  const [assignments, reloadAssignments] = useRead<{ assignments: AssignedWork[]; homework?: AssignedWork[] }>("/api/student/assignments", (d) => d && [d.assignments, d.homework ?? []].every((list) => Array.isArray(list) && list.every((row: any) => row && typeof row.id === "string" && typeof row.title === "string" && typeof row.subject === "string")));
  const [teacherLessons, reloadTeachers] = useRead<{ lessons: Array<{ id: string; title: string | null; subject: string; lessonHref: string }> }>("/api/student/teacher-lessons", (d) => d && Array.isArray(d.lessons) && d.lessons.every((row: any) => row && typeof row.id === "string" && nullableText(row.title) && typeof row.subject === "string" && studentTarget(row.lessonHref)));
  const [offline, setOffline] = useState(false);
  const [queue, setQueue] = useState("Not checked yet.");
  // Said openly at the top: a pupil must not believe that unsent work was handed in.
  const [unsent, setUnsent] = useState<{ text: string; problem: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [moreLessons, setMoreLessons] = useState(false);
  const young = identity.grade != null && identity.grade >= 1 && identity.grade <= 3;
  const refresh = useCallback(async () => {
    setRefreshing(true); await Promise.all([reloadToday(), reloadGoverned(), reloadAssignments(), reloadTeachers()]); setRefreshing(false);
  }, [reloadToday, reloadGoverned, reloadAssignments, reloadTeachers]);
  useVisibleInterval(refresh, 60000);
  useEffect(() => { if (!navigator.onLine) void refresh(); }, [refresh]);
  useEffect(() => {
    const online = () => { setOffline(false); };
    const disconnected = () => setOffline(true);
    setOffline(!navigator.onLine);
    window.addEventListener("online", online); window.addEventListener("offline", disconnected);
    return () => { window.removeEventListener("online", online); window.removeEventListener("offline", disconnected); };
  }, [refresh]);
  useEffect(() => {
    let live = true;
    async function readQueue() {
      if (!identity.userId || !identity.schoolId) return;
      try {
        const entries = await getQueue({ userId: identity.userId, schoolId: identity.schoolId });
        const pending = entries.filter((entry) => entry.status === "pending" || entry.status === "sending").length;
        const attention = entries.some((entry) => entry.status === "failed" || entry.status === "conflict" || entry.syncState === "AUTH_REQUIRED");
        if (live) setUnsent(attention ? { text: "Some of your work has not been sent to your school.", problem: true } : pending ? { text: `${pending} ${pending === 1 ? "piece of work is" : "pieces of work are"} waiting to be sent.`, problem: false } : null);
        if (live) setQueue(attention ? "Saved work needs attention · open sync status" : pending ? `${pending} saved on this device · waiting for server confirmation` : "No pending work found on this device");
      } catch { if (live) { setQueue("Save status unavailable · check sync status"); setUnsent({ text: "We cannot tell if all your work was sent.", problem: true }); } }
    }
    void readQueue(); const unsubscribe = subscribeToQueueChanges(() => void readQueue());
    return () => { live = false; unsubscribe(); };
  }, [identity.userId, identity.schoolId]);
  const action = nextActionDisplay(governed, today);
  const planCurrent = today.state === "ready" && today.data?.availability === "current";
  const assignedCurrent = assignments.state === "ready";
  const work = [...(assignments.data?.assignments ?? []), ...(assignments.data?.homework ?? [])].filter((item) => !item.submission?.turnedInAt);
  const lessons = [...(today.data?.items ?? []), ...(today.data?.catchUpItems ?? [])].filter((item, index, all) => item.status !== "completed" && all.findIndex((other) => other.id === item.id || other.contentId === item.contentId) === index);
  // A lesson that sits in one of today's periods is shown there and nowhere else.
  const periods = planCurrent && today.data?.schoolDay?.mode === "timetable" ? today.data.schoolDay.items : [];
  const inPeriod = new Set((today.data?.items ?? []).filter((item) => periods.some((period) => period.scheduledWorkId === item.id)).map((item) => item.contentId));
  const otherLessons = lessons.filter((item) => !inPeriod.has(item.contentId));
  const limit = 3;
  const dueWork = work.filter((item) => item.isOverdue || item.dueAt && Date.parse(item.dueAt) <= Date.now() + 86400000);
  const rows = [...dueWork, ...work.filter((item) => !dueWork.includes(item))];
  const title = action.state === "ready" ? action.title : action.state === "loading" ? "Finding your next lesson…" : action.state === "empty" ? "Choose what to learn" : "Your next step is unavailable";
  const nextSubject = action.state !== "ready" ? null : governed.data?.available ? governed.data.subject : [...(today.data?.items ?? []), ...(today.data?.catchUpItems ?? [])].find((item) => item.lessonHref === action.href)?.subject;
  // Subjects and counts come only from today's plan, and only while it is known to be current.
  const subjects = new Map<string, { done: number; total: number }>();
  if (planCurrent) {
    // A Civics lesson taught in the Social Studies period counts for Social Studies.
    const taughtIn = new Map<string, string>();
    for (const item of periods) {
      const { subject, isBreak } = describePeriod(item.periodLabel ?? "Class", item.subject);
      if (!subject || isBreak) continue;
      subjects.set(subjectLabel(subject), { done: 0, total: 0 });
      if (item.scheduledWorkId) taughtIn.set(item.scheduledWorkId, subject);
    }
    for (const item of today.data?.items ?? []) {
      const name = subjectLabel(taughtIn.get(item.id) ?? item.subject), count = subjects.get(name) ?? { done: 0, total: 0 };
      subjects.set(name, { done: count.done + (item.status === "completed" ? 1 : 0), total: count.total + 1 });
    }
  }
  const now = new Date();
  const lessonList = <><ul className="home-list">{otherLessons.slice(0, moreLessons ? undefined : limit).map((item) => {
    const body = <><SubjectPicture subject={item.subject} /><span><b>{item.title}</b><small>{subjectLabel(item.subject)}{item.status === "in_progress" ? " · Started" : ""}{!planCurrent ? " · Last loaded" : ""}</small><SavedState contentId={item.contentId} href={item.lessonHref} offline={offline} /></span></>;
    return <li key={item.id}>{studentTarget(item.lessonHref) ? <Link className="home-row" href={item.lessonHref}>{body}</Link> : <div className="home-row">{body}<span className="pdv2-error">Cannot be opened</span></div>}</li>;
  })}</ul>{otherLessons.length > limit && <InteractiveButton onClick={() => setMoreLessons(!moreLessons)} aria-expanded={moreLessons}>{moreLessons ? "Show fewer" : `Show all ${otherLessons.length}`}</InteractiveButton>}</>;
  const handIn = <section key="hand-in" className="home-panel" aria-labelledby="hand-in-heading"><h2 id="hand-in-heading">To hand in</h2>
    {assignments.state === "loading" ? <p role="status">Loading…</p> : !assignedCurrent ? <p role="status" className="pdv2-error">Your work could not load. Work shown here may have changed.</p> : rows.length === 0 ? <p>Nothing to hand in.</p> : null}
    {rows.length > 0 && <ul className="home-list">{(expanded ? rows : rows.slice(0, limit)).map((item) => <li key={item.id}><Link className="home-row" href={workHref(item)}><SubjectPicture subject={item.subject} /><span><span className="sr-only">Open {item.kind === "HOMEWORK" ? "homework" : "assignment"}: </span><b>{item.title}</b><small className={item.isOverdue ? "home-late" : undefined}>{dueText(item)}{!assignedCurrent ? " · Last loaded" : ""}</small></span></Link></li>)}</ul>}
    {rows.length > limit && <InteractiveButton onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>{expanded ? "Show fewer" : `Show all ${rows.length}`}</InteractiveButton>}</section>;

  return <main className="home" aria-labelledby="home-heading">
    <header className="home-top"><div><h1 id="home-heading">Hi, {identity.name.split(" ")[0]}!</h1><p>{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: SCHOOL_TIME })}</p></div>
      <div className="pdv2-top-actions"><span className="pdv2-status" role="status">{offline ? "No connection · this may be old" : ""}</span><NotificationBell tactile /><InteractiveButton href="/student/messages">Messages</InteractiveButton></div>
      {/* On a phone the list below the next lesson is off the screen, so work that is late or due soon is named here too. */}
      {dueWork[0] && <Link className="home-due" href={workHref(dueWork[0])}><span className="sr-only">Open due work: </span><b>{dueWork[0].title}</b><small className={dueWork[0].isOverdue ? "home-late" : undefined}>{dueText(dueWork[0])}{dueWork.length > 1 ? ` · ${dueWork.length - 1} more below` : ""}</small></Link>}</header>
    <div role="status">{unsent && <div className="home-unsent" data-problem={unsent.problem || undefined}><p>{unsent.text}</p><InteractiveButton href="/student/offline-status">{unsent.problem ? "See what to do" : "See my work"}</InteractiveButton></div>}</div>
    <div className="home-grid">
      <section className="pdv2-hero home-next" aria-labelledby="next-heading" aria-busy={action.state === "loading"}>
        <div className="home-next-words"><p>{action.state === "empty" ? "Nothing is set for you now" : "Your next lesson"}</p><h2 id="next-heading">{title}</h2>
          {action.state !== "loading" && <p>{action.state === "ready" ? action.reason : action.message}</p>}
          <div className="pdv2-hero-actions">{action.state === "ready" ? offline ? <InteractiveButton primary disabled>Connect to continue</InteractiveButton> : <InteractiveButton primary href={action.href}>{young ? "Start" : action.label}</InteractiveButton> : action.state === "empty" ? <InteractiveButton primary href="/student/lessons">See lessons</InteractiveButton> : action.state !== "loading" ? <InteractiveButton primary onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "Checking…" : "Try again"}</InteractiveButton> : <p role="status">Loading…</p>}
            <InteractiveButton href="/student/ai-tutor">Get help</InteractiveButton></div></div>
        <SubjectScene subject={nextSubject} />
      </section>
      <div className="home-side">
        {dueWork.length > 0 && handIn}
        <section className="home-panel" aria-labelledby="week-heading"><h2 id="week-heading">{now.toLocaleDateString("en-GB", { month: "long", timeZone: SCHOOL_TIME })}</h2>
          <ol className="home-week" aria-label="This week">{schoolWeek(now).map((day) => <li key={day.key} aria-current={day.isToday ? "date" : undefined}>{day.name}<b>{day.number}</b></li>)}</ol>
          <InteractiveButton href="/student/schedule">My schedule</InteractiveButton></section>
        <section className="home-panel" aria-labelledby="day-heading"><h2 id="day-heading">Today</h2>
          {today.state === "loading" ? <p role="status">Loading…</p> : !planCurrent ? <p className="pdv2-error" role="status">{today.data?.availability === "stale" ? "This is an old plan. It may have changed." : "School plan could not load. You may still have work."}</p> : !lessons.length && !periods.length ? <p>No more lessons today.</p> : null}
          {periods.length > 0 ? <ol className="home-list" aria-label="Today's classes">{periods.map((item) => {
            const period = describePeriod(item.periodLabel ?? "Class", item.subject);
            const [from, until] = (clockRange(item.timeRange) ?? "").split(" – ");
            const lesson = today.data?.items.find((row) => row.id === item.scheduledWorkId);
            const open = !period.isBreak && item.title && studentTarget(item.primaryAction.href);
            const body = <><span className="home-time">{from ? <><b>{from}</b>{until && <small>to {until}</small>}</> : <small>No time set</small>}</span>
              <span><b>{period.subject ? subjectLabel(period.subject) : period.name}</b>{!period.isBreak && item.title && <span>{item.title}</span>}{period.subject && <small>{period.name}</small>}{lesson && <SavedState contentId={lesson.contentId} href={lesson.lessonHref} offline={offline} />}</span>
              {!period.isBreak && PERIOD_STATE[item.status] && <small className="home-state">{PERIOD_STATE[item.status]}</small>}</>;
            return <li key={item.id} data-state={item.status} data-break={period.isBreak || undefined}>{open ? <Link className="home-row" href={item.primaryAction.href}>{body}</Link> : <div className="home-row">{body}</div>}</li>;
          })}</ol> : lessonList}</section>
        {dueWork.length === 0 && handIn}
        <section className="home-panel" aria-labelledby="finished-heading"><h2 id="finished-heading">Finished today</h2>
          {planCurrent && typeof today.data?.completedCount === "number" ? <p className="home-count"><b>{today.data.completedCount}</b> lesson{today.data.completedCount === 1 ? "" : "s"}</p> : <p>Not known right now.</p>}
          <p><small>This is work you finished. It does not measure mastery.</small></p><InteractiveButton href="/student/progress">My progress</InteractiveButton></section>
      </div>
      <div className="home-main">
        {subjects.size > 0 && <section aria-labelledby="subjects-heading"><h2 id="subjects-heading">My subjects</h2>
          <ul className="home-subjects">{[...subjects].map(([name, { done, total }]) => <li key={name}><Link href="/student/learn" data-subject={name}><SubjectPicture subject={name} /><span><b>{name}</b><small>{total ? `${done} of ${total} lesson${total === 1 ? "" : "s"} finished today` : "No lesson set for today"}</small>{total > 0 && <progress value={done} max={total} aria-hidden="true" />}</span></Link></li>)}</ul></section>}
        {periods.length > 0 && otherLessons.length > 0 && <section className="home-panel" aria-labelledby="more-heading"><h2 id="more-heading">More lessons</h2>{lessonList}</section>}
        <section className="home-more" aria-label="More for you">
          <details><summary>School news</summary><AnnouncementBanner /></details>
          <details><summary>From my teachers</summary>{teacherLessons.state !== "ready" && <p role="status">{teacherLessons.state === "loading" ? "Loading…" : "Teacher lessons could not load. Try Refresh."}</p>}<ul className="home-list">{teacherLessons.data?.lessons.map((lesson) => <li key={lesson.id}><Link className="home-row" href={lesson.lessonHref}><SubjectPicture subject={lesson.subject} /><span><b>{lesson.title ?? "Teacher lesson"}</b><small>{subjectLabel(lesson.subject)}{teacherLessons.state === "error" ? " · Last loaded" : ""}</small></span></Link></li>)}</ul>{teacherLessons.state === "ready" && teacherLessons.data?.lessons.length === 0 && <p>Nothing from your teachers yet.</p>}</details>
          <details><summary>{liveClassOn() ? "Live classes and calendar" : "Calendar"}</summary>{liveClassOn() && <LiveSessionBanner />}<InteractiveButton href="/student/events">Open calendar</InteractiveButton></details>
          <details><summary>Work saved on this device</summary><p>{queue}</p><div className="pdv2-support-actions"><InteractiveButton href="/student/offline-lessons">Saved lessons</InteractiveButton><InteractiveButton href="/student/offline-status">Sending my work</InteractiveButton></div></details>
          <InteractiveButton onClick={() => void refresh()} disabled={refreshing} aria-busy={refreshing}>{refreshing ? "Checking…" : "Refresh"}</InteractiveButton>
        </section>
      </div>
    </div>
  </main>;
}

const PERIOD_STATE: Record<string, string> = { current: "Now", missed: "Ended", completed: "Finished" };
function validLesson(row: any): boolean {
  return !!row && typeof row.id === "string" && typeof row.title === "string" && typeof row.subject === "string" && typeof row.lessonHref === "string" && typeof row.contentId === "string" && ["not_started", "in_progress", "completed"].includes(row.status);
}
const nullableText = (value: unknown) => value == null || typeof value === "string";
function validToday(d: any): boolean {
  return !!d && ["current", "stale", "unavailable"].includes(d.availability) &&
    Array.isArray(d.items) && d.items.every(validLesson) &&
    (!d.catchUpItems || Array.isArray(d.catchUpItems) && d.catchUpItems.every(validLesson)) &&
    (d.completedCount == null || Number.isInteger(d.completedCount) && d.completedCount >= 0) &&
    (!d.todayFocus || typeof d.todayFocus.primaryHref === "string" && typeof d.todayFocus.primaryLabel === "string" && typeof d.todayFocus.currentOrNext === "string") &&
    (!d.schoolDay || nullableText(d.schoolDay.note) && Array.isArray(d.schoolDay.items) && d.schoolDay.items.every((row: any) => row && typeof row.id === "string" && nullableText(row.subject) && nullableText(row.title) && nullableText(row.periodLabel) && nullableText(row.timeRange) && typeof row.status === "string" && row.primaryAction && typeof row.primaryAction.href === "string" && typeof row.primaryAction.label === "string"));
}
