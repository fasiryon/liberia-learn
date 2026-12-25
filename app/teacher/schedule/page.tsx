"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChooseLesson, type ChooseSlot } from "@/components/staff/ChooseLesson";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { useVisibleInterval } from "@/lib/hooks/useVisibleInterval";
import { homeDay, SCHOOL_TIME, schoolClock, type HomeRow } from "@/lib/teacher/homeDay";
import { clockRange } from "@/lib/timetable/periodDisplay";
import { liveClassOn } from "@/lib/meetings/liveClass";
import "@/components/student/StudentHome.css";
import "@/components/staff/TeacherSchedule.css";

type Plan = { id: string; lessonTitle: string; contentId: string | null; classId: string | null; plannedDate: string | null; bindingStatus: string };
type Item = {
  id: string; classId: string; className: string; contentId: string; title: string; subject: string; scheduledDate: string;
  startTime?: string | null; endTime?: string | null; periodNumber?: number | null; completedCount: number; totalStudents: number;
  /** False when the server would refuse a change by this person. */
  canChange?: boolean; isDelivered?: boolean; lessonPlan?: Pick<Plan, "id" | "lessonTitle"> | null;
  /** Sent once homework is part of the schedule: null when the lesson has none yet. */
  homework?: { id: string; dueAt: string | null } | null;
};
/** addSubjects: the subjects this person may add to the class, or null for all. */
type ClassInfo = { id: string; name: string; subject?: string | null; addSubjects?: string[] | null };
type Slot = { id: string; classId: string; subject: string; dayOfWeek: string; periodLabel: string; startTime: string | null; endTime: string | null; room: string | null; mine?: boolean; class: { name: string } | null; lessonPlan?: Pick<Plan, "id" | "lessonTitle"> | null };
type Meeting = { id: string; classId: string; periodName: string | null; liveStatus: string; startedAt: string | null; endedAt: string | null; attendeeCount: number };
type Week = { items: Item[]; classes: ClassInfo[]; timetable: Slot[]; timetableLessons?: Array<{ timetableId: string; date: string; title: string; contentId: string | null }>; homeworkDue?: Array<{ id: string; title: string; className: string; dueAt: string }>; savedLessonPlans: Plan[] };

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const addDays = (date: string, days: number) => { const next = new Date(`${date}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + days); return next.toISOString().slice(0, 10); };
const dayIndex = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
const mondayOf = (date: string) => addDays(date, -dayIndex(date));
const schoolToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: SCHOOL_TIME }).format(new Date());
const words = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });
/** At the weekend the page opens on Monday, the next school day. */
const openingDay = (today: string) => (dayIndex(today) > 4 ? addDays(mondayOf(today), 7) : today);
const periodNumber = (name: string) => Number(/\bperiod\s*(\d+)/i.exec(name)?.[1]) || null;
async function send(url: string, method: string, body?: object) {
  const res = await fetch(url, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  return { ok: res.ok, status: res.status, body: await res.json().catch(() => null) };
}

export default function TeacherSchedulePage() {
  const [today, setToday] = useState(schoolToday);
  const [day, setDay] = useState(() => openingDay(schoolToday()));
  const [week, setWeek] = useState<{ start: string; data: Week } | null>(null);
  const [failed, setFailed] = useState(false);
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [said, setSaid] = useState<{ words: string; problem?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [plans, setPlans] = useState<Record<string, string>>({});
  const [planning, setPlanning] = useState(false);
  const asked = useRef("");
  const start = mondayOf(day);

  const load = useCallback(async (monday: string) => {
    asked.current = monday;
    try {
      const res = await fetch(`/api/teacher/schedule?weekOf=${monday}`, { cache: "no-store" });
      const data = res.ok ? await res.json() : null;
      if (!Array.isArray(data?.items) || !Array.isArray(data.timetable) || !Array.isArray(data.classes)) throw new Error("unavailable");
      if (asked.current === monday) { setWeek({ start: monday, data }); setFailed(false); }
    } catch { if (asked.current === monday) setFailed(true); }
  }, []);
  const loadMeetings = useCallback(async () => {
    if (!liveClassOn()) return;
    try { const res = await fetch(`/api/teacher/meetings?date=${schoolToday()}`); const body = await res.json(); if (res.ok && Array.isArray(body.meetings)) setMeetings(body.meetings); } catch { /* The last answer stays. */ }
  }, []);
  useEffect(() => { void load(start); }, [load, start]);
  useVisibleInterval(useCallback(() => { setToday(schoolToday()); void loadMeetings(); }, [loadMeetings]), 30000);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("published") === "1" && params.get("className")) setSaid({ words: `The lesson is now on the schedule of ${params.get("className")}.` });
    if (params.get("planning") === "next-week") { setPlanning(true); setDay(addDays(mondayOf(schoolToday()), 7)); }
  }, []);

  // Another week's lessons are never shown under this week's dates.
  const data = week?.start === start ? week.data : null;
  const dayName = words(day, { weekday: "long" });
  const items = (data?.items ?? []).filter((row) => row.scheduledDate.slice(0, 10) === day);
  const slots = (data?.timetable ?? []).filter((row) => row.mine !== false && row.dayOfWeek === dayName.toUpperCase());
  const { rows, otherLessons } = homeDay(
    slots.map((row) => ({ ...row, className: row.class?.name ?? null, assignment: null })),
    items.map((row) => ({ ...row, periodNumber: row.periodNumber ?? null, startTime: row.startTime ?? null })),
    schoolClock(new Date()),
  );
  /** In the order of the day. A lesson without a time comes last. */
  const others = otherLessons.map((row) => items.find((item) => item.id === row.id)!).sort((a, b) => (a.startTime?.padStart(5, "0") ?? "99:99").localeCompare(b.startTime?.padStart(5, "0") ?? "99:99"));
  const canAdd = (classId: string) => { const found = data?.classes.find((row) => row.id === classId); return Boolean(found) && found!.addSubjects?.length !== 0; };
  const addable = (data?.classes ?? []).filter((row) => row.addSubjects?.length !== 0);
  const past = day < today;
  const due = (data?.homeworkDue ?? []).filter((row) => row.dueAt.slice(0, 10) === day);
  const saturday = data && (data.items.some((row) => row.scheduledDate.slice(0, 10) === addDays(start, 5)) || data.timetable.some((row) => row.mine !== false && row.dayOfWeek === "SATURDAY"));
  const goTo = (next: string) => { setDay(next); setChoosing(null); setSaid(null); };

  /** One change at a time. The page changes only after the server says yes. */
  async function change(key: string, url: string, method: string, body: object | undefined, failure: string, done: (answer: any) => void) {
    setBusy(key); setSaid(null);
    try {
      const answer = await send(url, method, body);
      if (answer.ok) done(answer.body); else setSaid({ words: [403, 409].includes(answer.status) && answer.body?.error ? answer.body.error : failure, problem: true });
    } catch { setSaid({ words: failure, problem: true }); } finally { setBusy(null); }
  }
  const changeItems = (next: (rows: Item[]) => Item[]) => setWeek((held) => held && { ...held, data: { ...held.data, items: next(held.data.items) } });
  const markTaught = (item: Item) => { if (confirm(`Mark "${item.title}" as taught?`)) void change(item.id, `/api/teacher/schedule/${item.id}/deliver`, "PATCH", {}, "The lesson was not marked as taught. Please try again.", () => changeItems((all) => all.map((row) => row.id === item.id ? { ...row, isDelivered: true } : row))); };
  const remove = (item: Item) => { if (confirm(`Take "${item.title}" off the schedule?`)) void change(item.id, `/api/teacher/schedule?id=${encodeURIComponent(item.id)}`, "DELETE", undefined, "The lesson was not taken off. Please try again.", () => changeItems((all) => all.filter((row) => row.id !== item.id))); };

  function planPart(slotId: string, classId: string, contentId: string | null, plan: Slot["lessonPlan"]) {
    if (plan) return <p>Lesson plan: {plan.lessonTitle}</p>;
    const options = (data?.savedLessonPlans ?? []).filter((row) => row.bindingStatus !== "bound" && (!row.classId || row.classId === classId) && (!contentId || !row.contentId || row.contentId === contentId));
    if (!options.length) return null;
    return <div className="schedule-actions"><label>Lesson plan<select value={plans[slotId] ?? ""} onChange={(event) => setPlans((held) => ({ ...held, [slotId]: event.target.value }))}><option value="">Choose a saved plan</option>{options.map((row) => <option key={row.id} value={row.id}>{row.lessonTitle}</option>)}</select></label>
      <InteractiveButton disabled={!plans[slotId] || busy === `plan-${slotId}`} onClick={() => void change(`plan-${slotId}`, "/api/teacher/lesson-plan/bind", "POST", { planId: plans[slotId], slotId }, "The plan was not added. Please try again.", () => { setSaid({ words: "The plan is added." }); void load(start); })}>Add this plan</InteractiveButton></div>;
  }

  /** Online classes are for today, and only for the class's own teacher. */
  function onlinePart(slot: Slot) {
    if (!liveClassOn() || day !== today || meetings === null || data?.classes.find((row) => row.id === slot.classId)?.addSubjects !== null) return null;
    const meeting = meetings.find((row) => row.classId === slot.classId && row.periodName === slot.periodLabel), key = `live-${slot.id}`, wait = busy === key;
    if (!meeting) return <InteractiveButton disabled={wait} onClick={() => void change(key, "/api/teacher/meetings", "POST", { classId: slot.classId, scheduledDate: today, periodName: slot.periodLabel, subject: slot.subject }, "The online class was not set up. Please try again.", () => void loadMeetings())}>Set up an online class</InteractiveButton>;
    if (meeting.liveStatus === "SCHEDULED") return <InteractiveButton disabled={wait} onClick={() => void change(key, `/api/teacher/meetings/${meeting.id}/start`, "POST", undefined, "The online class did not start. Please try again.", (body) => { if (body?.joinUrl) window.open(body.joinUrl, "_blank"); void loadMeetings(); })}>Start the online class</InteractiveButton>;
    if (meeting.liveStatus === "LIVE") return <div className="schedule-actions"><p>Online now. {meeting.attendeeCount} joined.</p><InteractiveButton disabled={wait} onClick={() => { if (confirm("End this online class?")) void change(key, `/api/teacher/meetings/${meeting.id}/end`, "PATCH", undefined, "The online class did not end. Please try again.", () => void loadMeetings()); }}>End the online class</InteractiveButton></div>;
    const length = meeting.startedAt && meeting.endedAt ? Math.round((Date.parse(meeting.endedAt) - Date.parse(meeting.startedAt)) / 60000) : null;
    return <p>The online class has ended{length !== null ? ` after ${length} ${length === 1 ? "minute" : "minutes"}` : ""}.</p>;
  }

  function time(from: string | null | undefined, until: string | null | undefined) {
    const [first, last] = (clockRange([from, until].filter(Boolean).join("-") || null) ?? "").split(" – ");
    return <span className="home-time">{first ? <><b>{first}</b>{last && <small>to {last}</small>}</> : <small>No time set</small>}</span>;
  }

  function card(row: HomeRow | null, item: Item | undefined) {
    const slot = row ? slots.find((found) => found.id === row.id) : undefined;
    const onTimetable = slot && data?.timetableLessons?.find((found) => found.timetableId === slot.id && found.date === day);
    const lesson = item ?? onTimetable;
    const subject = row ? row.subject : item!.subject, className = row ? row.className : item!.className, classId = row ? row.classId : item!.classId;
    const heading = [subject && subjectLabel(subject), className].filter(Boolean).join(" · ") || row!.name;
    const mayChange = item && item.canChange !== false, open = row && choosing === row.id;
    const more = [slot && onlinePart(slot), item ? mayChange && planPart(item.id, classId, item.contentId, item.lessonPlan) : slot && planPart(slot.id, classId, null, slot.lessonPlan), mayChange && <InteractiveButton disabled={busy === item.id} onClick={() => remove(item)}>Take off the schedule</InteractiveButton>].filter(Boolean);
    return <li key={row?.id ?? item!.id} className="schedule-slot" data-now={day === today && row?.state === "now" || undefined}>
      <div className="schedule-line">{time(row ? row.startTime : item!.startTime, row ? row.endTime : item!.endTime)}<SubjectPicture subject={subject} />
        <div className="schedule-what"><h3>{heading}{day === today && row?.state === "now" && <span className="home-state"> · Now</span>}</h3>
          <p>{lesson ? lesson.contentId ? <Link href={`/teacher/lesson/${encodeURIComponent(lesson.contentId)}`}>{lesson.title}</Link> : lesson.title : "No lesson set for this time"}</p>
          {item && onTimetable && onTimetable.title !== item.title && <small>My timetable says: {onTimetable.title}</small>}
          {(slot?.room || item && item.totalStudents > 0 || !row && item!.periodNumber != null) && <small>{[!row && item!.periodNumber != null && `Period ${item!.periodNumber}`, slot?.room && `Room: ${slot.room}`, item && item.totalStudents > 0 && `${item.completedCount} of ${item.totalStudents} pupils have finished it`].filter(Boolean).join(" · ")}</small>}
          {item && !mayChange && <small>You can look at this lesson. Your school&apos;s administrator can assign you to the class so you can change it.</small>}</div>
        <div className="schedule-actions">
          {item?.isDelivered ? <span className="schedule-taught">✓ Taught</span> : mayChange && day <= today && <InteractiveButton primary disabled={busy === item.id} onClick={() => markTaught(item)}>Mark as taught</InteractiveButton>}
          {item?.homework ? <InteractiveButton href={`/teacher/homework/${item.homework.id}`}>{item.homework.dueAt ? `Homework due ${words(item.homework.dueAt, { day: "numeric", month: "short" })}` : "Homework given"}<span className="sr-only"> for {item.title}</span></InteractiveButton>
            : item?.homework === null && item.isDelivered && mayChange && <InteractiveButton href={`/teacher/schedule/${item.id}/homework`} aria-label={`Give homework for ${item.title}`}>Give homework</InteractiveButton>}
          {row && !lesson && !past && canAdd(classId) && <InteractiveButton primary aria-expanded={Boolean(open)} aria-label={`Choose a lesson for ${heading}, ${row.name}`} onClick={() => setChoosing(open ? null : row.id)}>Choose a lesson</InteractiveButton>}
        </div></div>
      {open && !lesson && chooser({ classId, subject, startTime: row.startTime, endTime: row.endTime, periodNumber: periodNumber(row.name) })}
      {more.length > 0 && <details><summary>More<span className="sr-only"> for {heading}</span></summary><div className="schedule-extra">{more.map((part, index) => <div key={index}>{part}</div>)}</div></details>}
    </li>;
  }
  const chooser = (slot?: ChooseSlot) => <ChooseLesson key={slot ? choosing : "any"} classes={addable} slot={slot} date={day} dayName={dayName} onClose={() => setChoosing(null)} onSaved={(title) => { setChoosing(null); setSaid({ words: `${title} is on the schedule for ${dayName}.` }); void load(start); }} />;

  return <div className="home schedule" aria-busy={!data && !failed}>
    <header className="home-top"><div><h1>My schedule</h1><p>{words(day, { weekday: "long", day: "numeric", month: "long" })}{day === today ? " · Today" : ""}</p></div>
      {day !== openingDay(today) && <InteractiveButton onClick={() => goTo(openingDay(today))}>{openingDay(today) === today ? "Go to today" : "Go to Monday"}</InteractiveButton>}</header>
    <nav className="schedule-week" aria-label="Choose a day">
      <InteractiveButton aria-label="Week before" onClick={() => goTo(addDays(day, -7))}>← Before</InteractiveButton>
      <div className="schedule-days">{DAYS.slice(0, saturday || dayIndex(day) === 5 ? 6 : 5).map((name, index) => { const date = addDays(start, index); return <button key={date} type="button" aria-pressed={date === day} data-today={date === today || undefined} aria-label={`${words(date, { weekday: "long", day: "numeric", month: "long" })}${date === today ? ", today" : ""}`} onClick={() => goTo(date)}>{name.slice(0, 3)}<b>{Number(date.slice(8))}</b></button>; })}</div>
      <InteractiveButton aria-label="Week after" onClick={() => goTo(addDays(day, 7))}>After →</InteractiveButton>
    </nav>
    {planning && <p className="home-unsent">This is next week. Open a lesson, then choose Plan This Lesson to write and save its plan.</p>}
    <div role="status">{said && !said.problem && <div className="home-unsent"><p>{said.words}</p></div>}</div>
    <div role="alert">{said?.problem && <div className="home-unsent" data-problem><p>{said.words}</p></div>}</div>
    {failed && <div className="home-unsent" data-problem role="alert"><p>{data ? "Your schedule could not be refreshed. It may be old." : "Your schedule could not load."}</p><InteractiveButton onClick={() => { setFailed(false); void load(start); }}>Try again</InteractiveButton></div>}
    {!data ? !failed && <p role="status">Loading your day…</p> : <>
      {rows.length > 0 ? <ol className="schedule-list" aria-label={`My periods on ${dayName}`}>{rows.map((row) => row.isBreak
        ? <li key={row.id} className="schedule-break">{time(row.startTime, row.endTime)}<span>{row.name}</span></li>
        : card(row, items.find((item) => item.id === row.workId)))}</ol>
        : <p>{data.timetable.some((row) => row.mine !== false) ? `Nothing is on your timetable for ${dayName}.` : "Your school has not put classes on your timetable yet."}</p>}
      {others.length > 0 && <section aria-labelledby="others-heading"><h2 id="others-heading">{rows.length ? "Also planned, outside your periods" : `Lessons planned for ${dayName}`}</h2><ul className="schedule-list">{others.map((item) => card(null, item))}</ul></section>}
      {due.length > 0 && <section aria-labelledby="due-heading"><h2 id="due-heading">Homework due</h2><ul className="schedule-list">{due.map((row) => <li key={row.id}><Link className="home-row schedule-slot" href={`/teacher/homework/${row.id}`}><span><b>{row.title}</b><small>{row.className}</small></span></Link></li>)}</ul></section>}
      {!past && addable.length > 0 && <section aria-label="Add a lesson at another time">{choosing === "any" ? <div className="schedule-slot"><h2>Add a lesson at another time</h2>{chooser()}</div> : <div className="schedule-actions"><InteractiveButton onClick={() => setChoosing("any")}>Add a lesson at another time</InteractiveButton><InteractiveButton href="/teacher/create-lesson">Lesson helper</InteractiveButton></div>}</section>}
    </>}
  </div>;
}
