"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";
import { averagePercent, markOutOf } from "@/lib/assignments/marks";

type ClassOption = { id: string; name: string; subject: string };
type StudentRow = { id: string; name: string };
type AssignmentCol = { id: string; title: string; points: number; dueAt: string | null };
type HomeworkCol = { id: string; title: string; dueAt: string | null };
type SubmissionCell = {
  id: string;
  studentId: string;
  assignmentId: string;
  grade: number | null;
  gradedAt: string | null;
  aiGrade: number | null;
  teacherApproved: boolean;
  autoReleasedAt: string | null;
};

type GradebookData = {
  classes: ClassOption[];
  selectedClass?: ClassOption;
  students?: StudentRow[];
  assignments?: AssignmentCol[];
  submissions?: SubmissionCell[];
  homework?: HomeworkCol[];
  homeworkMarks?: Array<{ homeworkId: string; studentId: string; mark: number | null }>;
};

export default function GradebookPage() {
  const [data, setData] = useState<GradebookData | null>(null);
  const [classId, setClassId] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingAiOnly, setPendingAiOnly] = useState(false);

  const fetchData = useCallback((cid: string) => {
    setLoading(true);
    setError(null);
    const url = cid ? `/api/teacher/gradebook?classId=${cid}` : "/api/teacher/gradebook";
    fetch(url, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Failed to load gradebook");
        return json as GradebookData;
      })
      .then(setData)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchData("");
  }, [fetchData]);

  function handleClassChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const cid = e.target.value;
    setClassId(cid);
    if (cid) fetchData(cid);
    else setData((d) => d ? { classes: d.classes } : null);
  }

  const cellMap = useMemo(() => {
    const map = new Map<string, SubmissionCell>();
    for (const s of data?.submissions ?? []) {
      map.set(`${s.studentId}:${s.assignmentId}`, s);
    }
    return map;
  }, [data?.submissions]);

  const pendingAiCount = useMemo(
    () =>
      (data?.submissions ?? []).filter(
        (s) => s.aiGrade !== null && !s.teacherApproved,
      ).length,
    [data?.submissions],
  );

  const visibleAssignments = useMemo(() => {
    if (!pendingAiOnly) return data?.assignments ?? [];
    const aidsWithPending = new Set(
      (data?.submissions ?? [])
        .filter((s) => s.aiGrade !== null && !s.teacherApproved)
        .map((s) => s.assignmentId),
    );
    return (data?.assignments ?? []).filter((a) => aidsWithPending.has(a.id));
  }, [data?.assignments, data?.submissions, pendingAiOnly]);

  const studentAverages = useMemo(() => {
    const avgs = new Map<string, number | null>();
    for (const student of data?.students ?? []) {
      const average = averagePercent(visibleAssignments.map((a) => ({ score: cellMap.get(`${student.id}:${a.id}`)?.grade ?? null, points: a.points })));
      avgs.set(student.id, average === null ? null : Math.round(average));
    }
    return avgs;
  }, [data?.students, visibleAssignments, cellMap]);

  // Homework stands beside the assignments and is never counted in their average. Null means handed in, not marked yet.
  const homework = pendingAiOnly ? [] : data?.homework ?? [];
  const homeworkMark = useMemo(
    () => new Map((data?.homeworkMarks ?? []).map((m) => [`${m.studentId}:${m.homeworkId}`, m.mark])),
    [data?.homeworkMarks],
  );
  const homeworkAverage = (studentId: string) => {
    const marks = homework.map((hw) => homeworkMark.get(`${studentId}:${hw.id}`)).filter((m): m is number => typeof m === "number");
    return marks.length > 0 ? Math.round(marks.reduce((a, b) => a + b, 0) / marks.length) : null;
  };

  const classes = data?.classes ?? [];
  const students = data?.students ?? [];
  const assignments = visibleAssignments;

  const none = <span aria-label="No mark">–</span>;

  return (
    <div className="home" aria-busy={loading}>
      <header className="home-top">
        <div><h1>Gradebook</h1><p>Assignment grades and homework marks, shown apart.</p></div>
        <InteractiveButton href="/teacher/assignments/grading">{pendingAiCount > 0 ? `Marking, ${pendingAiCount} to check` : "Marking"}</InteractiveButton>
      </header>

      <div className="staff-tools">
        <label className="staff-field">Class
          <select value={classId} onChange={handleClassChange}>
            <option value="">Select a class…</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name} · {subjectLabel(c.subject)}</option>)}
          </select>
        </label>
        {classId && pendingAiCount > 0 && <InteractiveButton aria-pressed={pendingAiOnly} onClick={() => setPendingAiOnly((v) => !v)}>Only work with a suggested mark to check ({pendingAiCount})</InteractiveButton>}
        {/* A file, not a page: a plain link, so nothing is fetched before it is asked for. */}
        {classId && <a className="pdv2-action" href={`/api/teacher/gradebook/export?classId=${classId}`}>Download as a table</a>}
      </div>

      {error ? <div className="home-unsent" data-problem role="alert"><p>{error}</p></div>
        : loading ? <section className="home-panel" role="status"><p>Loading the gradebook…</p></section>
        : !classId ? <section className="home-panel"><p>Select a class above to view the gradebook.</p></section>
        : students.length === 0 ? <section className="home-panel"><p>No enrolled students found for this class.</p></section>
        : <section className="home-panel">
          <div className="staff-table" tabIndex={0} role="region" aria-label="Marks of the class">
            <table>
              <thead><tr>
                <th scope="col">Student</th>
                {assignments.map((a) => <th key={a.id} scope="col">{a.title}<small>out of {a.points}</small></th>)}
                <th scope="col" data-total>Assignment average</th>
                {homework.map((hw) => <th key={hw.id} scope="col">{hw.title}<small>Homework</small></th>)}
                {homework.length > 0 && <th scope="col" data-total>Homework average</th>}
              </tr></thead>
              <tbody>{students.map((student) => {
                const avg = studentAverages.get(student.id) ?? null, homeworkAvg = homeworkAverage(student.id);
                return <tr key={student.id}>
                  <th scope="row">{student.name}</th>
                  {assignments.map((a) => {
                    const cell = cellMap.get(`${student.id}:${a.id}`) ?? null, score = cell?.grade ?? null;
                    const toCheck = cell !== null && cell.aiGrade !== null && !cell.teacherApproved;
                    return <td key={a.id}>{toCheck && <span className="staff-dot" role="img" aria-label="Suggested mark to check" title="Suggested mark to check" />}{score !== null ? markOutOf(score, a.points) : none}</td>;
                  })}
                  <td data-total>{avg !== null ? `${avg}%` : none}</td>
                  {homework.map((hw) => { const mark = homeworkMark.get(`${student.id}:${hw.id}`); return <td key={hw.id}>{mark === undefined ? none : mark === null ? "To mark" : mark}</td>; })}
                  {homework.length > 0 && <td data-total>{homeworkAvg !== null ? `${homeworkAvg}%` : none}</td>}
                </tr>;
              })}</tbody>
            </table>
          </div>
          {pendingAiCount > 0 && <p><span className="staff-dot" aria-hidden="true" />The computer suggested a mark. A teacher has not checked it yet.</p>}
        </section>}
    </div>
  );
}
