import { DAY_WORDS, isSchoolDay, addDays, longDate } from "@/lib/guardian/childAttendance";
import type { ChildHome } from "@/lib/guardian/childSchool";
import type { Child } from "@/lib/guardian/parentVisitor";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { SubjectPicture } from "@/components/student/SubjectPicture";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { ParentHeader } from "./ParentHeader";
import { dueWords } from "./dueWords";

const SOON = 3;

export function ParentHome({ family, child, home }: { family: readonly Child[]; child: Child; home: ChildHome }) {
  const { today, week, lessons, work, away, messages } = home, mark = week?.find((day) => day.date === today)?.state ?? null;
  const title = !isSchoolDay(today) && !mark ? "There is no school today"
    : week === null ? "Today's attendance could not load"
    : mark === null ? "Attendance is not taken yet"
    : { HERE: `${child.first} was in school today`, LATE: `${child.first} came late today`, EXCUSED: `${child.first} was away today, and the school knows`, AWAY: `${child.first} was away today` }[mark];
  const askWhy = mark === "AWAY" && away?.some((day) => day.date === today);
  const titles = (lessons ?? []).flatMap((lesson) => lesson.title ?? []);
  const done = lessons?.length ? `${child.first} finished ${lessons.length === 1 ? "1 lesson" : `${lessons.length} lessons`} today${titles.length ? `: ${titles.join(", ")}` : ""}.` : null;
  // Work that is late or due in the next few days. The rest is on Schoolwork.
  const due = (work?.toDo ?? []).filter((row) => row.late || (row.dueAt && row.dueAt.slice(0, 10) <= addDays(today, SOON)));
  const needs = [
    ...(away ?? []).map((day) => ({ key: `away:${day.date}`, title: `Tell the school why ${child.first} was away`, says: longDate(day.date), href: "/guardian/attendance", action: "Tell them", tag: null as string | null })),
    ...due.slice(0, 4).map((row) => ({ key: row.key, title: row.title, says: `${subjectLabel(row.subject)} · ${dueWords(row.dueAt, today)}`, href: null, action: null, tag: row.late ? "Late" : "Not done yet" })),
    ...(messages ?? []).map((row) => ({ key: row.id, title: `Message from ${row.from}`, says: longDate(row.at), href: "/guardian/messages", action: "Read", tag: null })),
  ];
  const unread = [away, work, messages].includes(null);
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));

  return <div className="home"><ParentHeader title={`${child.first}'s day`} family={family} child={child} />
    <div className="parent-stack">
      <section className="home-next" aria-labelledby="today-heading"><div className="home-next-words"><p>Today, {longDate(today)}</p><h2 id="today-heading">{title}</h2>
        {askWhy && <p>Is everything all right? Tell the school why.</p>}{done && <p>{done}</p>}
        <div className="pdv2-hero-actions"><InteractiveButton primary href={askWhy ? "/guardian/attendance" : "/guardian/schoolwork"}>{askWhy ? "Tell the school" : "See schoolwork"}</InteractiveButton></div></div>
        <div className="home-art" aria-hidden="true"><SubjectPicture subject={lessons?.[0]?.subject ?? "LITERACY"} /></div></section>
      <div className={titles.length ? "parent-two" : "parent-stack"}>
        <section className="home-panel" aria-labelledby="needs-heading"><h2 id="needs-heading">Needs you</h2>
          {unread && <p role="status">Some of this could not load, so something may be missing.</p>}
          {needs.length ? <ul className="home-list">{needs.map((row) => <li key={row.key}><div className="home-row"><span><b>{row.title}</b><small>{row.says}</small></span>
            {row.tag && <span className="staff-tag" data-look={row.tag === "Late" || undefined}>{row.tag}</span>}{row.href && <InteractiveButton href={row.href} aria-label={`${row.action}: ${row.title}`}>{row.action}</InteractiveButton>}</div></li>)}</ul>
            : !unread && <p>Nothing needs you today.</p>}
          {due.length > 4 && <InteractiveButton href="/guardian/schoolwork">See all {due.length} pieces of work</InteractiveButton>}</section>
        {titles.length > 0 && <section className="home-panel" aria-labelledby="talk-heading"><h2 id="talk-heading">Talk about it tonight</h2>
          <p className="parent-big">Ask {child.first} what they learned about {titles[0]}.</p><p>You do not need to know the answer.</p></section>}
      </div>
      <section className="home-panel" aria-labelledby="week-heading"><h2 id="week-heading">This week</h2>{week === null ? <p>This week could not load.</p>
        : <ul className="parent-days">{Array.from({ length: 5 }, (_, index) => addDays(monday, index)).map((date) => { const day = week.find((row) => row.date === date); return <li key={date} data-state={day?.state} aria-current={date === today ? "date" : undefined}><b>{longDate(date).split(" ")[0]}</b>{day ? DAY_WORDS[day.state] : date === today ? "Not taken yet" : ""}</li>; })}</ul>}</section>
    </div></div>;
}
