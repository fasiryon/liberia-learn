"use client";

import { useAnswer } from "@/components/ministry/useAnswer";
import { count } from "@/components/ministry/figures";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { GRADES, NATIONAL_GATE, SUBJECTS, type CoverageResult } from "@/lib/curriculum/coverageShared";

/** Published lessons for every grade and subject. */
export default function MoeCoveragePage() {
  const { data, again } = useAnswer<CoverageResult>("/api/admin/curriculum/coverage", (body) => !!body.matrix && !!body.summary);
  return <div className="home" aria-busy={data === undefined}><header className="parent-top"><h1>Lessons ready</h1><p>Lessons that pupils can open now. {NATIONAL_GATE} in a subject counts as enough for a grade.</p></header>
    <section className="home-panel" aria-label="Lessons by grade and subject">{data === undefined ? <p role="status">Loading the lessons…</p> : data === null ? <><p role="alert">The lessons could not load.</p><InteractiveButton onClick={again}>Try again</InteractiveButton></> : <>
      <p className="parent-big">Enough lessons in {data.summary.passingCells} of {data.summary.totalCells} places</p><p>{data.deserts.length ? `${count(data.deserts.length, "place has", "places have")} no lesson yet.` : "Every grade has at least one lesson in every subject."} Counted {new Date(data.summary.generatedAt).toLocaleString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.</p>
      <div className="ministry-table ministry-grid"><table><thead><tr><th scope="col">Grade</th>{SUBJECTS.map((subject) => <th key={subject} scope="col">{subjectLabel(subject)}</th>)}</tr></thead><tbody>{GRADES.map((grade) => <tr key={grade}><th scope="row">{grade.replace("G", "Grade ")}</th>{SUBJECTS.map((subject) => { const cell = data.matrix[grade]?.[subject]; return <td key={subject} data-state={!cell ? undefined : cell.meetsGate ? "enough" : cell.approved ? "some" : "none"}>{!cell ? "Not known" : cell.approved || "None"}{cell?.meetsGate && <span className="sr-only">, enough</span>}</td>; })}</tr>)}</tbody></table></div></>}</section></div>;
}
