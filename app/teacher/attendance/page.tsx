"use client";

import { useEffect, useMemo, useState } from "react";
import { subjectLabel } from "@/components/student/classes/classesPresentation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type ClassInfo = {
  id: string;
  name: string;
  subject: string;
};

type StudentInfo = {
  studentId: string;
  name: string;
  currentGrade: number | null;
};

type AttendanceRecord = {
  studentId: string;
  status: StatusType;
  notes: string | null;
};

type StatusType = "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";

const STATUS_OPTIONS: StatusType[] = ["PRESENT", "LATE", "EXCUSED", "ABSENT"];

const STATUS_WORDS: Record<StatusType, string> = { PRESENT: "Present", LATE: "Late", EXCUSED: "Excused", ABSENT: "Absent" };

function formatDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

export default function TeacherAttendancePage() {
  const [classes, setClasses] = useState<ClassInfo[]>([]);
  const [classId, setClassId] = useState("");
  const [date, setDate] = useState(formatDate(new Date()));
  const [students, setStudents] = useState<StudentInfo[]>([]);
  // A student with no entry here is not marked. That is never sent, so nobody is told about it.
  const [statuses, setStatuses] = useState<Record<string, StatusType>>({});
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load(selectedClassId?: string, selectedDate?: string) {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (selectedClassId) params.set("classId", selectedClassId);
      if (selectedDate) params.set("date", selectedDate);
      const suffix = params.toString() ? `?${params.toString()}` : "";
      const res = await fetch(`/api/teacher/attendance${suffix}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Unable to load attendance.");

      const nextClasses = data.classes ?? [];
      setClasses(nextClasses);
      if (!selectedClassId && nextClasses.length > 0) {
        // Home opens this page for the class being taught.
        const wanted = new URLSearchParams(window.location.search).get("classId");
        setClassId(nextClasses.find((item: ClassInfo) => item.id === wanted)?.id ?? nextClasses[0].id);
        setDate(selectedDate ?? formatDate(new Date()));
        return;
      }

      const roster = data.roster ?? [];
      const attendance = data.attendance ?? [];
      const nextStatuses: Record<string, StatusType> = {};
      const nextNotes: Record<string, string> = {};

      for (const student of roster) {
        const record = attendance.find((item: AttendanceRecord) => item.studentId === student.studentId);
        if (record) nextStatuses[student.studentId] = record.status;
        nextNotes[student.studentId] = record?.notes ?? "";
      }

      setStudents(roster);
      setStatuses(nextStatuses);
      setSavedIds(new Set(Object.keys(nextStatuses)));
      setNotes(nextNotes);
      setSaved(false);
    } catch (err: any) {
      setError(err.message ?? "Unable to load attendance.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!classId) return;
    void load(classId, date);
  }, [classId, date]);

  const counts = useMemo(
    () => ({
      present: Object.values(statuses).filter((status) => status === "PRESENT").length,
      late: Object.values(statuses).filter((status) => status === "LATE").length,
      excused: Object.values(statuses).filter((status) => status === "EXCUSED").length,
      absent: Object.values(statuses).filter((status) => status === "ABSENT").length,
      unmarked: students.filter((student) => !statuses[student.studentId]).length,
    }),
    [statuses, students]
  );

  function markAll(status: StatusType) {
    setStatuses(Object.fromEntries(students.map((student) => [student.studentId, status])));
  }

  async function save() {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const records = students.filter((student) => statuses[student.studentId]).map((student) => ({
        studentId: student.studentId,
        status: statuses[student.studentId],
        notes: notes[student.studentId]?.trim() || null,
      }));

      const res = await fetch("/api/teacher/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId,
          date,
          records,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Unable to save attendance.");
      setSavedIds(new Set(records.map((record) => record.studentId)));
      setSaved(true);
    } catch (err: any) {
      setError(err.message ?? "Unable to save attendance.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="home" aria-busy={loading}>
      <header className="home-top"><div><h1>Daily Attendance</h1><p>Mark each pupil. A pupil with no mark is not sent to parents.</p></div></header>

      <div className="staff-tools">
        <label className="staff-field">Class
          <select value={classId} onChange={(event) => setClassId(event.target.value)}>
            <option value="">Select class...</option>
            {classes.map((item) => <option key={item.id} value={item.id}>{item.name} · {subjectLabel(item.subject)}</option>)}
          </select>
        </label>
        <label className="staff-field">Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <InteractiveButton onClick={() => void load(classId, date)}>Refresh</InteractiveButton>
      </div>

      <dl className="staff-counts">
        {([["Present", counts.present], ["Late", counts.late], ["Excused", counts.excused], ["Absent", counts.absent], ["Not marked", counts.unmarked]] as const)
          .map(([word, count]) => <div key={word}><dt>{word}</dt><dd>{count}</dd></div>)}
      </dl>

      <section className="home-panel" aria-labelledby="register">
        <h2 id="register">Register</h2>
        {loading ? <p role="status">Loading the register…</p>
          : !classId ? <p>Select a class to load the roster.</p>
          : students.length === 0 ? <p>This class has no enrolled students yet.</p>
          : <>
            <div className="staff-buttons" role="group" aria-label="Mark the whole class">
              {STATUS_OPTIONS.map((status) => <InteractiveButton key={status} onClick={() => markAll(status)}>All {STATUS_WORDS[status].toLowerCase()}</InteractiveButton>)}
            </div>
            <ul className="staff-roll">{students.map((student) => <li key={student.studentId}>
              <div><b>{student.name}</b>{student.currentGrade !== null && <small>Grade {student.currentGrade}</small>}</div>
              <select
                aria-label={`Attendance for ${student.name}`}
                value={statuses[student.studentId] ?? ""}
                onChange={(event) =>
                  setStatuses(({ [student.studentId]: _before, ...others }) =>
                    event.target.value ? { ...others, [student.studentId]: event.target.value as StatusType } : others
                  )
                }
              >
                {!savedIds.has(student.studentId) && <option value="">Not marked</option>}
                {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{STATUS_WORDS[status]}</option>)}
              </select>
              <input
                value={notes[student.studentId] ?? ""}
                onChange={(event) => setNotes((current) => ({ ...current, [student.studentId]: event.target.value }))}
                aria-label={`Note about ${student.name}`}
                disabled={!statuses[student.studentId]}
                placeholder={statuses[student.studentId] ? "Optional note" : "Mark first, then add a note"}
              />
            </li>)}</ul>
          </>}
        <div role="alert">{error && <div className="home-unsent" data-problem><p>{error}</p></div>}</div>
        <div role="status">{saved && <p><b>{counts.unmarked ? `Saved. Not marked yet: ${counts.unmarked}. Parents are not told about them.` : "Attendance saved."}</b></p>}</div>
        <InteractiveButton primary onClick={save} disabled={saving || counts.unmarked === students.length || !classId}>{saving ? "Saving..." : "Save Attendance"}</InteractiveButton>
      </section>
    </div>
  );
}
