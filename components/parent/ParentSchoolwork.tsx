import { dayOf } from "@/lib/guardian/childAttendance";
import type { MarkedWork, Schoolwork, SubjectState, WorkToDo } from "@/lib/guardian/childSchool";
import type { Child } from "@/lib/guardian/parentVisitor";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { ParentHeader } from "./ParentHeader";
import { dueWords } from "./dueWords";

const FIRST = 6;
const Face = ({ subject }: { subject: string }) => <span className="staff-face" aria-hidden="true">{subjectLabel(subject)[0]}</span>;
function Listed<T extends { key: string }>({ rows, children }: { rows: T[]; children: (row: T) => React.ReactNode }) {
  const list = (part: T[]) => <ul className="home-list">{part.map((row) => <li key={row.key}>{children(row)}</li>)}</ul>;
  return <>{list(rows.slice(0, FIRST))}{rows.length > FIRST && <details><summary>See {rows.length - FIRST} more</summary>{list(rows.slice(FIRST))}</details>}</>;
}

/** `subjects` is undefined when that part is switched off, and null when it could not be read. */
export function ParentSchoolwork({ family, child, work, subjects, now }: { family: readonly Child[]; child: Child; work: Schoolwork | null; subjects?: SubjectState[] | null; now: Date }) {
  const today = dayOf(now);
  return <div className="home"><ParentHeader title="Schoolwork" family={family} child={child} /><div className="parent-stack">
    {!work ? <div className="home-unsent" data-problem role="alert"><p>The schoolwork could not load. Please open this page again.</p></div> : <div className="parent-two">
      <section className="home-panel" aria-labelledby="todo-heading"><h2 id="todo-heading">To do</h2>{work.toDo.length ? <Listed<WorkToDo> rows={work.toDo}>{(row) => <div className="home-row"><Face subject={row.subject} /><span><b>{row.title}</b><small>{subjectLabel(row.subject)} · {dueWords(row.dueAt, today)}</small></span><span className="staff-tag" data-look={row.late || undefined}>{row.late ? "Late" : "Not done yet"}</span></div>}</Listed> : <p>Nothing to hand in.</p>}</section>
      <section className="home-panel" aria-labelledby="marked-heading"><h2 id="marked-heading">Marked by the teacher</h2>
        {work.marked.length ? <Listed<MarkedWork> rows={work.marked}>{(row) => <div className="home-row"><Face subject={row.subject} /><span><b>{row.title}</b><small>{row.words ? `“${row.words}”` : subjectLabel(row.subject)}</small></span><span className="staff-tag">{row.mark > row.points ? "Ask the teacher about this mark" : `${row.mark} out of ${row.points}`}</span></div>}</Listed> : <p>No marks yet.</p>}
        {work.waiting > 0 && <p>{work.waiting === 1 ? "1 piece of work is" : `${work.waiting} pieces of work are`} handed in and waiting for the teacher.</p>}</section></div>}
    {subjects !== undefined && <section className="home-panel" aria-labelledby="subjects-heading"><h2 id="subjects-heading">How each subject is going</h2>
      {subjects === null ? <p>This could not load.</p> : !subjects.length ? <p>{child.first} is not in a class yet.</p> : <ul className="home-list">{subjects.map((row) => <li key={row.subject}><div className="home-row"><Face subject={row.subject} /><span><b>{subjectLabel(row.subject)}</b>{!row.state && <small>Not enough work yet to say</small>}</span>{row.state && <span className="staff-tag" data-look={row.state === "PRACTICE" || undefined}>{row.state === "WELL" ? "Going well" : "Needs practice"}</span>}</div></li>)}</ul>}</section>}
  </div></div>;
}
