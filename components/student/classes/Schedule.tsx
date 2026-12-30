import Link from "next/link";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import type { ScheduleDay, ScheduleReadModel } from "@/lib/student/classes.server";
import { SubjectPicture } from "../SubjectPicture";
import "../StudentHome.css";
import "../StudentPages.css";
import { classTarget, PERIOD_STATE_LABEL, subjectLabel } from "./classesPresentation";

const shortDate = (date: string, weekday: boolean) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-LR", { ...(weekday ? { weekday: "short" as const } : {}), day: "numeric", month: "short", timeZone: "UTC" });

function Links({ links }: { links: ScheduleDay["periods"][number]["links"] }) {
  const safe = links.filter((link) => classTarget(link.href));
  if (!safe.length) return null;
  return <div className="pdv2-period-links">{safe.map((link) => <InteractiveButton key={link.href} href={link.href} aria-label={`Open lesson: ${link.title}`}>Lesson: {link.title} →</InteractiveButton>)}</div>;
}

function Day({ day }: { day: ScheduleDay }) {
  const empty = !day.periods.length && !day.otherWork.length;
  return <section className="pdv2-schedule-day" aria-labelledby={`day-${day.date}`} data-today={day.isToday || undefined}>
    <h2 id={`day-${day.date}`}>{day.isToday ? "Today" : day.dayName} <span className="pdv2-meta">{shortDate(day.date, day.isToday)}</span></h2>
    {empty && <p className="pdv2-learn-empty">No classes are on the timetable today.</p>}
    {day.periods.length > 0 && <ol className="pdv2-period-list">{day.periods.map((period) => <li key={period.id} data-state={period.state} data-break={!period.subject || undefined}>
      <span className="pdv2-period-time">{period.timeRange ?? "Time not set"}</span>
      {period.subject && <SubjectPicture subject={period.subject} />}
      <div>
        {period.subject ? <>
          <p className="pdv2-row-title"><Link href={`/student/classes/${encodeURIComponent(period.classId)}`}>{subjectLabel(period.subject)}</Link></p>
          <p className="pdv2-meta">{[period.periodLabel, period.room && `Room ${period.room}`, period.teacherName].filter(Boolean).join(" · ")}</p>
        </> : <p className="pdv2-row-title">{period.periodLabel}</p>}
        <Links links={period.links} />
      </div>
      <span className={`pdv2-period-state pdv2-period-${period.state}`}>{PERIOD_STATE_LABEL[period.state]}</span>
    </li>)}</ol>}
    {day.otherWork.length > 0 && <>
      <h3 className="pdv2-subhead">{day.periods.length ? "Other scheduled work" : "Scheduled work"}</h3>
      <ul className="pdv2-period-list">{day.otherWork.map((row) => <li key={row.scheduledWorkId} data-state={row.state}>
        <span className="pdv2-period-time">{row.timeRange ?? (row.periodNumber ? `Period ${row.periodNumber}` : "Time not set")}</span>
        <SubjectPicture subject={row.subject} />
        <div><p className="pdv2-row-title">{subjectLabel(row.subject)}</p><Links links={row.links} /></div>
        <span className={`pdv2-period-state pdv2-period-${row.state}`}>{PERIOD_STATE_LABEL[row.state]}</span>
      </li>)}</ul>
    </>}
  </section>;
}

/**
 * Class schedule from the school's weekly timetable plus dated scheduled work.
 * A week is shown only from real timetable rows; nothing is padded or invented.
 */
export function ScheduleView({ model, view }: { model: ScheduleReadModel | "unavailable"; view: "today" | "week" }) {
  const ready = typeof model === "object" && model.availability === "current" ? model : null;
  const todayDay = ready?.days.find((day) => day.isToday);
  return <main className="home schedule-page" aria-labelledby="schedule-heading">
    <header className="home-top">
      <div><h1 id="schedule-heading">My schedule</h1>
        {ready && <p className="pdv2-meta">{new Date(`${ready.today}T00:00:00Z`).toLocaleDateString("en-LR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })} · School time ({ready.timeZone})</p>}</div>
      <div className="pdv2-top-actions">
        <nav aria-label="Schedule view" className="pdv2-segmented">
          <Link href="/student/schedule" aria-current={view === "today" ? "page" : undefined}>Today</Link>
          <Link href="/student/schedule?view=week" aria-current={view === "week" ? "page" : undefined}>Week</Link>
        </nav>
        <InteractiveButton href="/student/classes">My classes</InteractiveButton>
        <InteractiveButton href="/student/events">Calendar</InteractiveButton>
      </div>
    </header>
    {model === "unavailable" && <p role="status" className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">Unavailable</span> Your schedule could not load. This does not mean you have no classes. Try again.</p>}
    {ready && !ready.enrolled && <p className="pdv2-learn-empty">You are not enrolled in a class yet, so there is no schedule to show. Your teacher or school adds you to classes.</p>}
    {ready && ready.enrolled && !ready.timetableConfigured && <p className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">Not set up</span> Your school has not set up a class timetable yet. Lessons your teachers scheduled for a date still appear below.</p>}
    {ready?.truncated && <p role="status" className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">Partial</span> Your timetable has more entries than can be shown here. Ask your teacher for the full timetable.</p>}
    {ready && ready.enrolled && (view === "today"
      ? todayDay && <div className="pdv2-plan"><Day day={todayDay} /></div>
      : <>
        {todayDay && todayDay !== ready.days[0] && <a className="ll3-btn schedule-to-today" href={`#day-${todayDay.date}`}>Go to today</a>}
        <div className="pdv2-week">{ready.days.map((day) => <div key={day.date} className="pdv2-plan"><Day day={day} /></div>)}</div></>)}
  </main>;
}
