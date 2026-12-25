import { DAY_WORDS, longDate, longestAway, type AttendanceDay } from "@/lib/guardian/childAttendance";
import type { AwayDay, ChildTeacher } from "@/lib/guardian/childSchool";
import type { Child } from "@/lib/guardian/parentVisitor";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { ParentHeader } from "./ParentHeader";
import { TellTheSchool } from "./TellTheSchool";

const monthWords = (month: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
const count = (days: number) => `${days} ${days === 1 ? "day" : "days"}`;
type Props = { family: readonly Child[]; child: Child; month: string; older: string; newer: string | null; days: AttendanceDay[] | null; away: AwayDay[] | null; teachers: ChildTeacher[]; canWrite: boolean };

export function ParentAttendance({ family, child, month, older, newer, days, away, teachers, canWrite }: Props) {
  const here = days?.filter((day) => day.state === "HERE" || day.state === "LATE").length ?? 0, late = days?.filter((day) => day.state === "LATE").length ?? 0;
  const run = days ? longestAway(days) : 0;
  return <div className="home"><ParentHeader title="Attendance" family={family} child={child} /><div className="parent-stack">
    {(away ?? []).slice().reverse().map((day) => <section key={day.date} className="home-panel" aria-label={`Away on ${longDate(day.date)}`}><h2>{child.first} was away on {longDate(day.date)}</h2>
      {canWrite && teachers.length ? <TellTheSchool child={{ id: child.id, first: child.first }} date={day.date} teachers={teachers} classId={day.classId} /> : <p>Please tell the school why.</p>}</section>)}
    {away === null && <p role="status">We could not check whether the school is waiting to hear from you.</p>}
    <section className="home-panel" aria-labelledby="month-heading"><h2 id="month-heading">{monthWords(month)}</h2>
      {days === null ? <p role="alert">The attendance could not load. Please open this page again.</p> : !days.length ? <p>No attendance was taken this month.</p> : <>
        <p className="parent-big">{count(here)} in school, {count(days.length - here)} away</p>{late > 0 && <p>{child.first} came late on {count(late)}.</p>}{run >= 3 && <p>{child.first} was away {count(run)} in a row.</p>}
        <ul className="parent-days">{days.map((day) => <li key={day.date} data-state={day.state}><b>{longDate(day.date).replace(/ \w+$/, "")}</b>{DAY_WORDS[day.state]}</li>)}</ul>
        <p>Only days when the teacher took attendance are here.</p></>}
      <div className="parent-picks"><InteractiveButton href={`/guardian/attendance?month=${older}`}>{monthWords(older)}</InteractiveButton>{newer && <InteractiveButton href={`/guardian/attendance?month=${newer}`}>{monthWords(newer)}</InteractiveButton>}</div></section>
  </div></div>;
}
