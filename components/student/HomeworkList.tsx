import Link from "next/link";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import type { StudentHomework } from "@/lib/homework/classWork";
import { dueText } from "@/lib/learner-experience/todayPresentation";
import { SubjectPicture } from "./SubjectPicture";
import { subjectLabel } from "./classes/classesPresentation";
import "./StudentHome.css";
import "./StudentPages.css";

/** Homework in the approved look: what is still to do, then what was handed in. A mark shows only when the teacher gave one. */
export function HomeworkList({ homework }: { homework: readonly StudentHomework[] }) {
  const todo = homework.filter((item) => !item.submission);
  const sent = homework.filter((item) => item.submission);
  const row = (item: StudentHomework) => <li key={item.id}><Link className="pages-row" href={`/student/homework/${encodeURIComponent(item.id)}`}>
    <SubjectPicture subject={item.subject} /><div><b>{item.title}</b><small>{subjectLabel(item.subject)} · {item.className}</small></div>
    <p className={`pages-marked${item.isOverdue ? " home-late" : ""}`}>{!item.submission ? dueText(item) : item.submission.score === null ? "Not marked yet" : `Teacher's mark: ${item.submission.score}`}</p></Link></li>;
  return <main className="home" aria-labelledby="homework-heading">
    <header className="home-top"><h1 id="homework-heading" data-tour="homework-list">Homework</h1><InteractiveButton href="/student/assignments">Assignments</InteractiveButton></header>
    <section aria-labelledby="homework-todo"><h2 id="homework-todo">To do</h2>
      {todo.length === 0 ? <div className="home-panel mt-3"><p>{homework.length === 0 ? "No homework here yet. Your teacher may also give you work under Assignments." : "Nothing to do. You handed everything in."}</p></div> : <ul className="pages-list mt-3">{todo.map(row)}</ul>}</section>
    {sent.length > 0 && <section className="mt-7" aria-labelledby="homework-sent"><h2 id="homework-sent">Handed in</h2><ul className="pages-list mt-3">{sent.map(row)}</ul></section>}
  </main>;
}
