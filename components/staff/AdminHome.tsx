import Link from "next/link";
import { classNeeds } from "@/lib/admin/classNeeds";
import type { SchoolHome } from "@/lib/admin/schoolDay";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { EventCalendar } from "@/components/EventCalendar";
import { NotificationBell } from "@/components/NotificationBell";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/TeacherHome.css";
import "@/components/staff/AdminHome.css";

const SHOWN = 6;
const TIME = "Africa/Monrovia";
const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

function Fact({ value, words, note, href }: { value: string | number | null; words: string; note?: string; href: string }) {
  return <li><Link href={href}><span>{words}</span><b data-unknown={!/\d/.test(String(value)) || undefined}>{value ?? "Not known"}</b>{note && <small>{note}</small>}</Link></li>;
}

export function AdminHome({ name, home, now }: { name: string | null; home: SchoolHome; now: Date }) {
  const { work, today, week, events, schoolDay } = home, classes = work?.classes ?? [];
  const hours = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIME, hour: "2-digit", hourCycle: "h23" }).format(now));
  const untaught = classes.filter((row) => !row.teacher), taking = classes.filter((row) => row.pupils > 0);
  const attendanceKnown = !taking.some((row) => row.markedToday === null), unmarked = schoolDay ? taking.filter((row) => row.markedToday === 0) : [];
  const place = (row: (typeof classes)[number]) => (!row.teacher ? 0 : classNeeds(row, schoolDay) ? 1 : 2);
  const listed = [...classes].sort((a, b) => place(a) - place(b));
  const hero = !work ? { title: "Your classes could not load", says: "Nothing here is shown as zero. Please open this page again.", action: "Try again", href: "/admin" }
    : !classes.length ? { title: "Add your first class", says: "Lessons, homework and attendance are given to a class.", action: "Add a class", href: "/admin/classes" }
    : untaught.length ? { title: untaught.length === 1 ? `${untaught[0].name} has no teacher` : `${untaught.length} classes have no teacher`, says: untaught.length === 1 ? "Choose who teaches it." : `${untaught.slice(0, 3).map((row) => row.name).join(", ")}${untaught.length > 3 ? " and more" : ""}.`, action: "Choose a teacher", href: "/admin/assignments" }
    : !attendanceKnown ? { title: "Today's attendance could not load", says: "It is not known which classes have taken it.", action: "See classes", href: "/admin/classes" }
    : unmarked.length ? { title: `Attendance is not taken yet in ${count(unmarked.length, "class", "classes")}`, says: `${unmarked.slice(0, 3).map((row) => row.name).join(", ")}${unmarked.length > 3 ? " and more" : ""}.`, action: "See classes", href: "/admin/classes" }
    : { title: "Every class has a teacher", says: !schoolDay ? "There is no attendance to take today." : taking.length ? "Attendance is taken in every class today." : "No pupils are in a class yet.", action: "See the timetable", href: "/admin/timetable" };
  const decisions = [
    home.setupUnfinished && { key: "setup", title: "Finish setting up your school", says: "Some steps are not done.", href: "/admin/onboarding" },
    !!home.flaggedMessages && { key: "flags", title: count(home.flaggedMessages, "message to check", "messages to check"), says: "A message was held for you to read.", href: "/admin/communications/flags" },
    !!home.invites && { key: "invites", title: count(home.invites, "invite not used yet", "invites not used yet"), says: "You may need to send it again.", href: "/admin/invites" },
  ].filter((row): row is { key: string; title: string; says: string; href: string } => !!row);
  const unchecked = [home.setupUnfinished, home.flaggedMessages, home.invites].includes(null);

  return <div className="home admin-home" data-testid="admin-stats-loaded">
    <header className="home-top">
      <div><h1>{hours < 12 ? "Good morning" : hours < 17 ? "Good afternoon" : "Good evening"}{name ? `, ${name}` : ""}</h1>
        <p>{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: TIME })}{home.schoolName ? ` · ${home.schoolName}` : ""}</p></div>
      <div className="staff-home-tools"><NotificationBell tactile /></div>
    </header>
    <div className="home-grid">
      <section className="pdv2-hero home-next" aria-labelledby="first-heading"><div className="home-next-words"><h2 id="first-heading">{hero.title}</h2><p>{hero.says}</p>
        <div className="pdv2-hero-actions"><InteractiveButton primary href={hero.href}>{hero.action}</InteractiveButton></div></div></section>

      <section className="admin-facts" aria-label="Today"><ul className="staff-facts">
        <Fact words="Pupils here" href="/admin/students" value={!today ? null : !today.marked ? "Not taken yet" : today.here}
          note={!today?.marked ? home.pupils === null ? undefined : `${count(home.pupils, "pupil")} in the school` : `of ${today.marked} marked so far. ${today.away} away${today.excused ? `, ${today.excused} with a reason` : ""}.`} />
        <Fact words="Attendance taken" href="/admin/classes" value={!work || !attendanceKnown ? null : taking.length === 0 ? "No pupils yet" : `${taking.filter((row) => row.markedToday).length} of ${taking.length}`} note={work && attendanceKnown && taking.length ? "classes today" : undefined} />
        <Fact words="Teachers" href="/admin/teachers" value={home.teachers} note="in the school" />
        <Fact words="Lessons taught" href="/admin/reports" value={work ? classes.reduce((sum, row) => sum + row.lessonsThisMonth, 0) : null} note="this month" />
      </ul></section>

      <div className="home-side">
        <section className="home-panel" aria-labelledby="decide-heading"><h2 id="decide-heading">Needs your decision</h2>
          {decisions.length > 0 && <ul className="home-list">{decisions.map((row) => <li key={row.key}><Link className="home-row" href={row.href}><span><b>{row.title}</b><small>{row.says}</small></span></Link></li>)}</ul>}
          {unchecked ? <p>Some of this could not be checked.</p> : !decisions.length && <p>Nothing needs your decision.</p>}
        </section>
        <section className="home-panel" aria-labelledby="week-heading"><h2 id="week-heading">Attendance, last 5 school days</h2>
          {!week ? <p>This could not load.</p> : week.every((row) => row.percent === null) ? <p>Attendance was not taken.</p> :
            <ol className="admin-week">{week.map((row) => <li key={row.day}><b>{row.percent === null ? "Not taken" : `${row.percent}%`}</b><i aria-hidden="true" style={{ height: `${(row.percent ?? 0) * 0.8}px` }} />
              <span>{new Date(row.day).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span></li>)}</ol>}
        </section>
        <section className="home-panel" aria-labelledby="soon-heading"><h2 id="soon-heading">Coming up</h2>
          {!events ? <p>The calendar could not load.</p> : !events.length ? <p>Nothing is on the calendar yet.</p> :
            <ul className="home-list">{events.map((row) => <li key={row.id}><div className="home-row"><span className="home-time"><b>{new Date(row.date).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: TIME })}</b></span><span>{row.title}</span></div></li>)}</ul>}
          <InteractiveButton href="/admin/events">School calendar</InteractiveButton>
        </section>
      </div>

      <div className="home-main">
        <section className="home-panel" aria-labelledby="classes-heading"><h2 id="classes-heading">Your classes</h2>
          {!work ? <p>Your classes could not load.</p> : !classes.length ? <p>No classes yet.</p> :
            <ul className="home-list">{listed.slice(0, SHOWN).map((row) => <li key={row.id}><Link className="home-row" href="/admin/classes"><span><b>{row.name}</b><small>{[subjectLabel(row.subject), row.teacher, count(row.pupils, "pupil")].filter(Boolean).join(" · ")}</small></span>
              {classNeeds(row, schoolDay) && <span className="staff-tag">{classNeeds(row, schoolDay)}</span>}</Link></li>)}</ul>}
          {classes.length > SHOWN && <p>Showing {SHOWN} of {classes.length}.</p>}
          <InteractiveButton href="/admin/classes">See all classes</InteractiveButton>
        </section>
        <section className="home-panel" aria-labelledby="hard-heading"><h2 id="hard-heading">Finding it hard</h2>
          {!work || work.assessed === null ? <p>This list could not be loaded.</p> : work.assessed === 0 ? <p>Not enough work yet. No pupil has been assessed.</p> : !work.findingItHard.length ? <p>No assessed pupil is below the level for their grade.</p> :
            <ul className="home-list">{work.findingItHard.slice(0, SHOWN).map((row) => <li key={row.studentId}><Link className="home-row" href={`/admin/students/${encodeURIComponent(row.studentId)}`}><span><b>{row.name}</b><small>{[row.className, subjectLabel(row.subject), row.why].filter(Boolean).join(" · ")}</small></span></Link></li>)}</ul>}
          {!!work && work.findingItHard.length > SHOWN && <p>Showing {SHOWN} of {work.findingItHard.length}.</p>}
          <InteractiveButton href="/admin/students">See all pupils</InteractiveButton>
        </section>
        <section className="home-more" aria-label="More for you"><details><summary>This month</summary><div><EventCalendar role="ADMIN" compact /></div></details></section>
      </div>
    </div>
  </div>;
}
