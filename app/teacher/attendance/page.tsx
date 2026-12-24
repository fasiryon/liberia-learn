"use client";

import { useEffect, useMemo, useState } from "react";
import { TeacherDashboardBackLink } from "@/app/teacher/TeacherDashboardBackLink";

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

const STATUS_STYLES: Record<StatusType, string> = {
  PRESENT: "bg-emerald-500/10 text-emerald-300 border-emerald-500/30",
  LATE: "bg-[var(--ll-yellow-soft)] text-[var(--ll-yellow)] border-amber-500/30",
  EXCUSED: "bg-sky-500/20 text-sky-200 border-sky-500/30",
  ABSENT: "bg-red-500/20 text-red-200 border-red-500/30",
};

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
    <main className="min-h-screen bg-[var(--ll-bg)] px-4 py-8 text-[var(--ll-text)]">
      <div className="mx-auto max-w-6xl space-y-6">
        <TeacherDashboardBackLink />
        <header>
          <h1 className="text-2xl font-bold">Daily Attendance</h1>
          <p className="mt-1 text-sm text-[var(--ll-text-muted)]">
            Mark the live class roster for the current day without leaving the teacher console.
          </p>
        </header>

        <section className="grid gap-4 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4 md:grid-cols-[1fr,220px,auto]">
          <div>
            <label className="text-xs text-[var(--ll-text-muted)]">Class</label>
            <select
              value={classId}
              onChange={(event) => setClassId(event.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-4 py-3 text-sm"
            >
              <option value="">Select class...</option>
              {classes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} - {item.subject.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs text-[var(--ll-text-muted)]">Date</label>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-4 py-3 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => void load(classId, date)}
            className="self-end rounded-xl border border-[var(--ll-border)] px-5 py-3 text-sm font-semibold text-[var(--ll-text)] hover:bg-[var(--ll-surface)]"
          >
            Refresh
          </button>
        </section>

        <section className="grid gap-3 md:grid-cols-5">
          <div className="rounded-xl border border-emerald-500/20 bg-[var(--ll-yellow)]/10 p-4 text-center">
            <p className="text-2xl font-bold text-[var(--ll-yellow)]">{counts.present}</p>
            <p className="text-xs text-[var(--ll-text)]">Present</p>
          </div>
          <div className="rounded-xl border border-amber-500/20 bg-[var(--ll-yellow-soft)] p-4 text-center">
            <p className="text-2xl font-bold text-[var(--ll-yellow)]">{counts.late}</p>
            <p className="text-xs text-[var(--ll-text)]">Late</p>
          </div>
          <div className="rounded-xl border border-sky-500/20 bg-sky-500/10 p-4 text-center">
            <p className="text-2xl font-bold text-sky-300">{counts.excused}</p>
            <p className="text-xs text-[var(--ll-text)]">Excused</p>
          </div>
          <div className="rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-center">
            <p className="text-2xl font-bold text-red-300">{counts.absent}</p>
            <p className="text-xs text-[var(--ll-text)]">Absent</p>
          </div>
          <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-surface)] p-4 text-center">
            <p className="text-2xl font-bold text-[var(--ll-text)]">{counts.unmarked}</p>
            <p className="text-xs text-[var(--ll-text)]">Not marked</p>
          </div>
        </section>

        <section className="flex flex-wrap gap-2">
          {STATUS_OPTIONS.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => markAll(status)}
              className={`rounded-full border px-4 py-2 text-xs font-semibold ${STATUS_STYLES[status]}`}
            >
              Mark All {status.toLowerCase()}
            </button>
          ))}
        </section>

        <section className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4">
          {error ? <p className="mb-4 text-sm text-red-300">{error}</p> : null}
          {saved ? <p className="mb-4 text-sm text-[var(--ll-yellow)]">{counts.unmarked ? `Saved. Not marked yet: ${counts.unmarked}. Parents are not told about them.` : "Attendance saved."}</p> : null}
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="h-16 animate-pulse rounded-xl bg-[var(--ll-surface)]/60" />
              ))}
            </div>
          ) : !classId ? (
            <p className="text-sm text-[var(--ll-text-muted)]">Select a class to load the roster.</p>
          ) : students.length === 0 ? (
            <p className="text-sm text-[var(--ll-text-muted)]">This class has no enrolled students yet.</p>
          ) : (
            <div className="space-y-3">
              {students.map((student) => (
                <div
                  key={student.studentId}
                  className="grid gap-3 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/60 p-4 md:grid-cols-[1.2fr,1fr,1.2fr]"
                >
                  <div>
                    <p className="font-semibold text-[var(--ll-text)]">{student.name}</p>
                    <p className="text-xs text-[var(--ll-text-faint)]">
                      Grade {student.currentGrade ?? "-"}
                    </p>
                  </div>
                  <select
                    aria-label={`Attendance for ${student.name}`}
                    value={statuses[student.studentId] ?? ""}
                    onChange={(event) =>
                      setStatuses(({ [student.studentId]: _before, ...others }) =>
                        event.target.value ? { ...others, [student.studentId]: event.target.value as StatusType } : others
                      )
                    }
                    className="min-h-11 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-4 py-3 text-sm"
                  >
                    {!savedIds.has(student.studentId) && <option value="">Not marked</option>}
                    {STATUS_OPTIONS.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                  <input
                    value={notes[student.studentId] ?? ""}
                    onChange={(event) =>
                      setNotes((current) => ({
                        ...current,
                        [student.studentId]: event.target.value,
                      }))
                    }
                    aria-label={`Note about ${student.name}`}
                    disabled={!statuses[student.studentId]}
                    placeholder={statuses[student.studentId] ? "Optional note" : "Mark first, then add a note"}
                    className="min-h-11 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-4 py-3 text-sm"
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        <button
          type="button"
          onClick={save}
          disabled={saving || counts.unmarked === students.length || !classId}
          className="rounded-xl bg-[var(--ll-yellow)] px-6 py-3 text-sm font-semibold text-[var(--ll-bg)] hover:opacity-90 disabled:opacity-60"
        >
          {saving ? "Saving..." : "Save Attendance"}
        </button>
      </div>
    </main>
  );
}
