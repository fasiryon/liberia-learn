"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

type ScheduleItem = {
  id: string;
  classId: string;
  className: string;
  contentId: string;
  title: string;
  subject: string;
  scheduledDate: string;
  startTime?: string | null;
  endTime?: string | null;
  periodNumber?: number | null;
  homework?: { id: string; dueAt: string | null } | null;
  completedCount: number;
  totalStudents: number;
  /** False when the server would refuse a change by this person. */
  canChange?: boolean;
  isDelivered?: boolean;
  deliveredAt?: string | null;
  lessonPlan?: LessonPlanSummary | null;
};

/** addSubjects: the subjects this person may add to the class, or null for all. */
type ClassInfo = { id: string; name: string; subject?: string | null; addSubjects?: string[] | null };
type HomeworkDue = { id: string; title: string; className: string; dueAt: string };
type TimetableItem = {
  id: string;
  classId: string;
  teacherId: string;
  subject: string;
  dayOfWeek: string;
  periodLabel: string;
  startTime: string | null;
  endTime: string | null;
  room: string | null;
  class: { id: string; name: string; subject: string } | null;
  lessonPlan?: LessonPlanSummary | null;
};

type LessonPlanSummary = {
  id: string;
  lessonTitle: string;
  contentId: string | null;
  classId: string | null;
  plannedDate: string | null;
  bindingStatus: string;
};

type MeetingInfo = {
  id: string;
  classId: string;
  periodName: string | null;
  subject: string | null;
  liveStatus: string;
  joinUrl: string | null;
  startedAt: string | null;
  endedAt: string | null;
  attendeeCount: number;
};

const DAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const SUBJECTS = [
  "MATH",
  "SCIENCE",
  "COMPUTER_SCIENCE",
  "ENGINEERING",
  "LITERACY",
  "CIVICS",
  "ARTS",
  "PE",
  "CAREER",
];

const DURATIONS = [
  { label: "30 min", minutes: 30 },
  { label: "45 min", minutes: 45 },
  { label: "60 min", minutes: 60 },
  { label: "90 min", minutes: 90 },
];

function toDateOnly(dateStr: string) {
  return new Date(dateStr).toISOString().slice(0, 10);
}

function addMinutes(time: string, minutes: number) {
  const [h, m] = time.split(":").map(Number);
  const date = new Date();
  date.setHours(h, m, 0, 0);
  date.setMinutes(date.getMinutes() + minutes);
  return date.toTimeString().slice(0, 5);
}

function isBreakPeriod(label: string): boolean {
  return /break|lunch|recess|assembly|free/i.test(label);
}

/** Lessons in the order of the school day. A lesson without a class time comes last. */
const dayOrder = (item: ScheduleItem) => (item.startTime ? item.startTime.padStart(5, "0") : "99:99");
const classTime = (item: ScheduleItem) =>
  [item.periodNumber != null ? `Period ${item.periodNumber}` : "", [item.startTime, item.endTime].filter(Boolean).join(" - ")].filter(Boolean).join(", ") || "No class time set";

const shortDay = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export default function TeacherSchedulePage() {
  const [items, setItems] = useState<ScheduleItem[]>([]);
  const [homeworkDue, setHomeworkDue] = useState<HomeworkDue[]>([]);
  const [classes, setClasses] = useState<ClassInfo[]>([]);
  const [timetable, setTimetable] = useState<TimetableItem[]>([]);
  const [savedPlans, setSavedPlans] = useState<LessonPlanSummary[]>([]);
  const [selectedPlanBySlot, setSelectedPlanBySlot] = useState<Record<string, string>>({});
  const [bindingSlot, setBindingSlot] = useState<string | null>(null);
  const [weekStart, setWeekStart] = useState("");
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    classId: "",
    subject: "",
    grade: 1,
    topic: "",
    date: "",
    startTime: "",
    duration: 45,
    notes: "",
  });
  const [meetings, setMeetings] = useState<MeetingInfo[]>([]);
  const [meetingOp, setMeetingOp] = useState<Record<string, boolean>>({});
  const [publishedClassName, setPublishedClassName] = useState<string | null>(
    null
  );
  const [publishSuccess, setPublishSuccess] = useState(false);
  const [planningMode, setPlanningMode] = useState(false);

  const loadMeetings = useCallback(() => {
    const today = new Date().toISOString().slice(0, 10);
    fetch(`/api/teacher/meetings?date=${today}`)
      .then((r) => r.json())
      .then((d) => setMeetings(d.meetings || []))
      .catch(() => {});
  }, []);

  function loadSchedule(weekOf?: string) {
    setLoading(true);
    const url = weekOf ? `/api/teacher/schedule?weekOf=${weekOf}` : "/api/teacher/schedule";
    fetch(url)
      .then((r) => r.json())
      .then((d) => {
        setItems(d.items || []);
        setHomeworkDue(d.homeworkDue || []);
        setClasses(d.classes || []);
        setTimetable(d.timetable || []);
        setSavedPlans(d.savedLessonPlans || []);
        setWeekStart(d.weekStart || "");
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadSchedule();
    loadMeetings();
    const interval = setInterval(loadMeetings, 30000);
    return () => clearInterval(interval);
  }, [loadMeetings]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setPublishedClassName(params.get("className"));
    setPublishSuccess(params.get("published") === "1");
    setPlanningMode(params.get("planning") === "next-week");
  }, []);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === form.classId) ?? null,
    [classes, form.classId]
  );

  useEffect(() => {
    const allowed = selectedClass?.addSubjects;
    const subject = allowed && !allowed.includes(selectedClass?.subject ?? "") ? allowed[0] : selectedClass?.subject;
    if (subject) setForm((f) => ({ ...f, subject }));
  }, [selectedClass]);

  function getWeekDates(): Date[] {
    if (!weekStart) return [];
    const monday = new Date(weekStart);
    return Array.from({ length: 5 }, (_, i) => {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      return d;
    });
  }

  function prevWeek() {
    const d = new Date(weekStart);
    d.setUTCDate(d.getUTCDate() - 7);
    loadSchedule(d.toISOString().slice(0, 10));
  }

  function nextWeek() {
    const d = new Date(weekStart);
    d.setUTCDate(d.getUTCDate() + 7);
    loadSchedule(d.toISOString().slice(0, 10));
  }

  async function handleDelete(id: string) {
    setError(null);
    const res = await fetch(`/api/teacher/schedule?id=${id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Unable to remove the lesson. Please try again.");
      return;
    }
    setItems((prev) => prev.filter((i) => i.id !== id));
  }

  // The lesson just closed on this screen: its homework opens by itself.

  async function handleDeliver(id: string) {
    const ok = confirm("Mark this lesson as delivered?");
    if (!ok) return;
    const res = await fetch(`/api/teacher/schedule/${id}/deliver`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(res.status === 403 && data.error ? data.error : "Unable to mark delivered. Please try again.");
      return;
    }
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, isDelivered: true, deliveredAt: new Date().toISOString() } : i))
    );
  }

  async function bindPlan(slotId: string) {
    const planId = selectedPlanBySlot[slotId];
    if (!planId) {
      setError("Choose a saved lesson plan first.");
      return;
    }
    setBindingSlot(slotId);
    setError(null);
    try {
      const res = await fetch("/api/teacher/lesson-plan/bind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId, slotId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? "Unable to bind lesson plan.");
      loadSchedule(weekStart ? weekStart.slice(0, 10) : undefined);
    } catch (bindError: any) {
      setError(bindError?.message ?? "Unable to bind lesson plan.");
    } finally {
      setBindingSlot(null);
    }
  }

  function planPicker(slotId: string, classId: string, contentId?: string | null) {
    const options = savedPlans.filter((plan) => {
      if (plan.bindingStatus === "bound") return false;
      if (plan.classId && plan.classId !== classId) return false;
      if (contentId && plan.contentId && plan.contentId !== contentId) return false;
      return true;
    });
    if (options.length === 0) return null;
    return (
      <div className="mt-2 space-y-1">
        <select
          value={selectedPlanBySlot[slotId] ?? ""}
          onChange={(event) =>
            setSelectedPlanBySlot((current) => ({ ...current, [slotId]: event.target.value }))
          }
          className="w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-2 py-1 text-[10px] text-[var(--ll-text)]"
        >
          <option value="">Attach plan...</option>
          {options.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.lessonTitle}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => bindPlan(slotId)}
          disabled={bindingSlot === slotId}
          className="rounded-full border border-[var(--ll-border)] px-2 py-0.5 text-[9px] text-[var(--ll-text)]"
        >
          {bindingSlot === slotId ? "Binding..." : "Bind plan"}
        </button>
      </div>
    );
  }

  function getMeeting(classId: string, periodName: string): MeetingInfo | null {
    return meetings.find((m) => m.classId === classId && m.periodName === periodName) ?? null;
  }

  async function handleScheduleSession(classId: string, periodName: string, subject: string) {
    const key = `${classId}::${periodName}`;
    setMeetingOp((prev) => ({ ...prev, [key]: true }));
    try {
      const today = new Date().toISOString().slice(0, 10);
      const res = await fetch("/api/teacher/meetings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId, scheduledDate: today, periodName, subject }),
      });
      if (res.ok) loadMeetings();
      else setError("Unable to schedule session.");
    } finally {
      setMeetingOp((prev) => ({ ...prev, [key]: false }));
    }
  }

  async function handleStartSession(meetingId: string) {
    setMeetingOp((prev) => ({ ...prev, [meetingId]: true }));
    try {
      const res = await fetch(`/api/teacher/meetings/${meetingId}/start`, { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        if (data.joinUrl) window.open(data.joinUrl, "_blank");
        loadMeetings();
      } else {
        setError("Unable to start session.");
      }
    } finally {
      setMeetingOp((prev) => ({ ...prev, [meetingId]: false }));
    }
  }

  async function handleEndSession(meetingId: string) {
    const ok = confirm("End this live session?");
    if (!ok) return;
    setMeetingOp((prev) => ({ ...prev, [meetingId]: true }));
    try {
      const res = await fetch(`/api/teacher/meetings/${meetingId}/end`, { method: "PATCH" });
      if (res.ok) loadMeetings();
      else setError("Unable to end session.");
    } finally {
      setMeetingOp((prev) => ({ ...prev, [meetingId]: false }));
    }
  }

  function isPast(dateStr: string) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const date = new Date(dateStr);
    date.setHours(0, 0, 0, 0);
    return date < today;
  }

  const conflictWarning = useMemo(() => {
    if (!form.classId || !form.date || !form.startTime) return null;
    const targetDate = form.date;
    const hasConflict = items.some((i) => {
      if (i.classId !== form.classId) return false;
      const itemDate = toDateOnly(i.scheduledDate);
      if (itemDate !== targetDate) return false;
      if (!i.scheduledDate) return false;
      return true;
    });
    return hasConflict
      ? `This class already has a lesson scheduled on ${targetDate}.`
      : null;
  }, [form.classId, form.date, form.startTime, items]);

  async function handleSchedule(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!form.classId || !form.subject || !form.topic || !form.date || !form.startTime) {
      setError("Please fill all required fields.");
      return;
    }
    if (isPast(form.date)) {
      setError("Date cannot be in the past.");
      return;
    }

    setSaving(true);
    try {
      const generateRes = await fetch("/api/admin/curriculum/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grade: Number(form.grade),
          subject: form.subject,
          topic: form.topic.trim(),
          mode: "lesson",
        }),
      });
      const generateData = await generateRes.json();
      if (!generateRes.ok || !generateData.contentId) {
        throw new Error(generateData.error || "Lesson generation failed");
      }

      const endTime = addMinutes(form.startTime, Number(form.duration));
      const scheduleRes = await fetch("/api/teacher/schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contentId: generateData.contentId,
          classId: form.classId,
          scheduledDate: form.date,
          startTime: form.startTime,
          endTime,
          deliveryNotes: form.notes || undefined,
        }),
      });
      const scheduleData = await scheduleRes.json();
      if (!scheduleRes.ok) {
        throw new Error(scheduleData.error || "Scheduling failed");
      }
      setShowForm(false);
      setForm({
        classId: "",
        subject: "",
        grade: 1,
        topic: "",
        date: "",
        startTime: "",
        duration: 45,
        notes: "",
      });
      loadSchedule();
    } catch (err: any) {
      setError(err.message || "Scheduling failed");
    } finally {
      setSaving(false);
    }
  }

  const weekDates = getWeekDates();

  return (
    <div className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)] px-4 py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex items-center gap-3 mb-6">
          <a
            href="/teacher/dashboard"
            className="flex items-center gap-1.5 text-sm text-[var(--ll-text-faint)] transition-colors hover:text-[var(--ll-yellow)]"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path
                d="M10 3L5 8l5 5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Back to Dashboard
          </a>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Weekly Schedule</h1>
            <p className="text-sm text-[var(--ll-text-muted)] mt-1">
              Manage lessons scheduled for your classes
            </p>
          </div>
          <div className="flex gap-2">
            <Link
              href="/teacher/create-lesson"
              className="rounded-xl border border-emerald-500/30 px-3 py-1.5 text-xs font-semibold text-[var(--ll-yellow)] hover:bg-[var(--ll-yellow)]/10"
            >
              Create with AI
            </Link>
            <button onClick={prevWeek} className="rounded-xl border border-[var(--ll-border)] px-3 py-1.5 text-xs text-[var(--ll-text)] hover:bg-[var(--ll-surface)]">&larr; Prev</button>
            <button onClick={() => loadSchedule()} className="rounded-xl border border-[var(--ll-border)] px-3 py-1.5 text-xs text-[var(--ll-text)] hover:bg-[var(--ll-surface)]">This Week</button>
            <button onClick={nextWeek} className="rounded-xl border border-[var(--ll-border)] px-3 py-1.5 text-xs text-[var(--ll-text)] hover:bg-[var(--ll-surface)]">Next &rarr;</button>
            <button
              onClick={() => setShowForm((v) => !v)}
              className="rounded-xl bg-[var(--ll-yellow)] px-3 py-1.5 text-xs font-semibold text-[var(--ll-bg)] hover:opacity-90"
            >
              {showForm ? "Close" : "Schedule Lesson"}
            </button>
          </div>
        </div>

        {error && !showForm && (
          <p role="alert" className="rounded-xl border border-[var(--ll-yellow)]/30 px-4 py-3 text-sm text-[var(--ll-yellow)]">{error}</p>
        )}

        {publishSuccess && publishedClassName && (
          <div className="rounded-xl border border-emerald-500/30 bg-[var(--ll-yellow)]/10 px-4 py-3 text-sm text-[var(--ll-yellow)]">
            Lesson published to {publishedClassName}.
          </div>
        )}

        {planningMode && (
          <div className="rounded-xl border border-[var(--ll-yellow)]/30 bg-[var(--ll-yellow)]/10 px-4 py-3 text-sm text-[var(--ll-text)]">
            Use next week lessons below, open a lesson, then choose Plan This Lesson to generate, edit, and save the plan.
          </div>
        )}

        {showForm && (
          <form onSubmit={handleSchedule} className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-6 space-y-4">
            <h2 className="text-lg font-semibold">Schedule Lesson</h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Class *</label>
                <select
                  value={form.classId}
                  onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                  required
                >
                  <option value="">Select class...</option>
                  {classes.filter((c) => c.addSubjects?.length !== 0).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Subject *</label>
                <select
                  value={form.subject}
                  onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                  required
                >
                  <option value="">Select subject...</option>
                  {(selectedClass?.addSubjects ?? SUBJECTS).map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, " ")}
                    </option>
                  ))}
                </select>
                {selectedClass?.subject && (
                  <p className="text-[10px] text-[var(--ll-text-faint)] mt-1">
                    Class subject: {selectedClass.subject}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Grade *</label>
                <select
                  value={form.grade}
                  onChange={(e) => setForm((f) => ({ ...f, grade: Number(e.target.value) }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((g) => (
                    <option key={g} value={g}>
                      Grade {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Topic / Lesson Title *</label>
                <input
                  value={form.topic}
                  onChange={(e) => setForm((f) => ({ ...f, topic: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                  placeholder="Fractions and Mixed Numbers"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Date *</label>
                <input
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Start Time *</label>
                <input
                  type="time"
                  value={form.startTime}
                  onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Duration *</label>
                <select
                  value={form.duration}
                  onChange={(e) => setForm((f) => ({ ...f, duration: Number(e.target.value) }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                >
                  {DURATIONS.map((d) => (
                    <option key={d.minutes} value={d.minutes}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[var(--ll-text-muted)]">Notes (optional)</label>
                <textarea
                  value={form.notes}
                  onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 text-sm text-[var(--ll-text)]"
                  rows={2}
                />
              </div>
            </div>
            {conflictWarning && (
              <p className="text-xs text-[var(--ll-yellow)]">{conflictWarning}</p>
            )}
            {error && <p className="text-xs text-red-300">{error}</p>}
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[var(--ll-yellow)] px-6 py-2.5 text-sm font-semibold text-[var(--ll-bg)] hover:opacity-90 disabled:opacity-60"
            >
              {saving ? "Scheduling..." : "Schedule Lesson"}
            </button>
          </form>
        )}

        {loading ? (
          <div className="h-60 rounded-xl bg-[var(--ll-surface)]/50 animate-pulse" />
        ) : (
          <div className="space-y-6">
            <section className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ll-text)]">Weekly Timetable</h2>
                  <p className="text-xs text-[var(--ll-text-faint)]">Fixed class sessions and ownership for daily operations.</p>
                </div>
              </div>
              {timetable.length === 0 ? (
                <p className="text-sm text-[var(--ll-text-muted)]">No timetable entries assigned yet.</p>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
                  {DAY_LABELS.map((label, index) => {
                    const dayKey = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"][index];
                    const dayItems = timetable.filter((item) => item.dayOfWeek === dayKey);
                    return (
                      <div key={dayKey} className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/50 p-3">
                        <p className="mb-2 text-xs font-semibold text-[var(--ll-text-muted)]">{label}</p>
                        {dayItems.length === 0 ? (
                          <p className="text-[10px] text-[var(--ll-text-faint)]">No timetable slots</p>
                        ) : (
                          <div className="space-y-2">
                            {dayItems.map((item) => {
                              const breakPeriod = isBreakPeriod(item.periodLabel);
                              const subject = item.subject.replace(/_/g, " ");
                              return (
                              <div
                                key={item.id}
                                className={`rounded-lg border bg-[var(--ll-bg)]/70 p-3 ${
                                  breakPeriod
                                    ? "border-[var(--ll-border)] opacity-60"
                                    : "border-[var(--ll-border-strong)]"
                                }`}
                              >
                                <p className="text-xs font-semibold text-[var(--ll-text)]">
                                  {breakPeriod ? item.periodLabel : `${item.periodLabel} - ${subject}`}
                                </p>
                                <p className="mt-1 text-[11px] text-[var(--ll-text-muted)]">
                                  {[item.startTime, item.endTime].filter(Boolean).join(" - ") || "Time TBD"}
                                </p>
                                {!breakPeriod && item.subject && (
                                  <p className="text-xs text-[var(--ll-yellow)]">
                                    {subject}
                                    {item.room ? ` - ${item.room}` : ""}
                                  </p>
                                )}
                                {item.lessonPlan ? (
                                  <p className="mt-1 rounded-full bg-[var(--ll-yellow)]/15 px-2 py-0.5 text-[10px] text-[var(--ll-yellow)]">
                                    Plan: {item.lessonPlan.lessonTitle}
                                  </p>
                                ) : (
                                  planPicker(item.id, item.classId, null)
                                )}
                                {!breakPeriod && (() => {
                                  const meeting = getMeeting(item.classId, item.periodLabel);
                                  const opKey = meeting ? meeting.id : `${item.classId}::${item.periodLabel}`;
                                  const busy = meetingOp[opKey] ?? false;
                                  if (!meeting) {
                                    return (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleScheduleSession(item.classId, item.periodLabel, item.subject)}
                                        className="mt-2 w-full rounded-lg border border-emerald-500/30 px-2 py-1 text-[10px] font-semibold text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-60"
                                      >
                                        {busy ? "Scheduling..." : "Schedule Live Session"}
                                      </button>
                                    );
                                  }
                                  if (meeting.liveStatus === "SCHEDULED") {
                                    return (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handleStartSession(meeting.id)}
                                        className="mt-2 w-full rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                                      >
                                        {busy ? "Starting..." : "Start Live Session"}
                                      </button>
                                    );
                                  }
                                  if (meeting.liveStatus === "LIVE") {
                                    return (
                                      <div className="mt-2 space-y-1">
                                        <div className="flex items-center justify-between gap-1">
                                          <span className="flex items-center gap-1 text-[10px] text-red-400">
                                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500" />
                                            Live · {meeting.attendeeCount} joined
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => handleEndSession(meeting.id)}
                                          className="w-full rounded-lg bg-red-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-500 disabled:opacity-60"
                                        >
                                          {busy ? "Ending..." : "End Session"}
                                        </button>
                                      </div>
                                    );
                                  }
                                  const durMin = meeting.startedAt && meeting.endedAt
                                    ? Math.round((new Date(meeting.endedAt).getTime() - new Date(meeting.startedAt).getTime()) / 60000)
                                    : null;
                                  return (
                                    <p className="mt-2 rounded-full bg-[var(--ll-silver-soft)] px-2 py-0.5 text-[10px] text-[var(--ll-silver)]">
                                      Session Ended{durMin !== null ? ` · ${durMin}m` : ""}
                                    </p>
                                  );
                                })()}
                              </div>
                            )})}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {items.length === 0 ? (
              <div className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-8 text-center text-sm text-[var(--ll-text-muted)]">
                No lessons scheduled yet. Schedule your first lesson.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-5">
                {weekDates.map((date, di) => {
                  const dateStr = date.toISOString().slice(0, 10);
                  const dayItems = items.filter(
                    (i) => new Date(i.scheduledDate).toISOString().slice(0, 10) === dateStr
                  ).sort((a, b) => dayOrder(a).localeCompare(dayOrder(b)));
                  const dueToday = homeworkDue.filter((row) => row.dueAt.slice(0, 10) === dateStr);
                  const isToday = dateStr === new Date().toISOString().slice(0, 10);

                  return (
                    <div key={di} className={`rounded-xl border ${isToday ? "border-emerald-500/30" : "border-[var(--ll-border)]"} bg-[var(--ll-bg)]/70 p-3`}>
                      <p className={`text-xs font-semibold mb-2 ${isToday ? "text-[var(--ll-yellow)]" : "text-[var(--ll-text-muted)]"}`}>
                        {DAY_LABELS[di]} {date.getUTCDate()}
                      </p>
                      {dayItems.length === 0 ? (
                        <p className="text-[10px] text-[var(--ll-text-faint)]">No lessons</p>
                      ) : (
                        <div className="space-y-2">
                          {dayItems.map((item) => {
                            const pct = item.totalStudents > 0 ? Math.round((item.completedCount / item.totalStudents) * 100) : 0;
                            const scheduledDateStr = toDateOnly(item.scheduledDate);
                            const past = isPast(scheduledDateStr);
                            const delivered = item.isDelivered;
                            const statusLabel = delivered
                              ? "Delivered"
                              : past
                              ? "Not Delivered"
                              : "Scheduled";
                            const statusColor = delivered
                              ? "bg-[var(--ll-yellow)]/20 text-[var(--ll-yellow)]"
                              : past
                              ? "bg-[var(--ll-yellow-soft)] text-[var(--ll-yellow)]"
                              : "bg-[var(--ll-silver-soft)] text-[var(--ll-silver)]";
                            return (
                              <div key={item.id} className="rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)]/50 p-3">
                                <p className="text-[11px] text-[var(--ll-text-muted)]">{classTime(item)}</p>
                                <p className="text-[11px] font-medium text-[var(--ll-text)] truncate">{item.title}</p>
                                <div className="mt-1 flex items-center justify-between">
                                  <span className="text-[9px] text-[var(--ll-yellow)]">{pct}% done</span>
                                  <span className={`rounded-full px-2 py-0.5 text-[9px] ${statusColor}`}>
                                    {statusLabel}
                                  </span>
                                </div>
                                {item.canChange === false ? (
                                  <p className="mt-2 text-[10px] text-[var(--ll-text-muted)]">You can look at this lesson. Your school&apos;s administrator can assign you to the class so you can change it.</p>
                                ) : (
                                <div className="mt-2 flex items-center gap-2">
                                  {!delivered && (
                                    <button
                                      onClick={() => handleDeliver(item.id)}
                                      className="rounded-full bg-[var(--ll-yellow)]/20 px-2 py-0.5 text-[9px] text-[var(--ll-yellow)] hover:bg-[var(--ll-yellow)]/30"
                                    >
                                      Mark Delivered
                                    </button>
                                  )}
                                  <button
                                    onClick={() => handleDelete(item.id)}
                                    className="rounded-full bg-red-500/10 px-2 py-0.5 text-[9px] text-red-300 hover:bg-red-500/20"
                                  >
                                    Remove
                                  </button>
                                </div>
                                )}
                                {delivered && (item.homework ? (
                                  <Link href={`/teacher/homework/${item.homework.id}`} aria-label={`Open the homework for ${item.title}`} className="mt-2 inline-block text-[11px] text-[var(--ll-yellow)] underline">
                                    {item.homework.dueAt ? `Homework due ${shortDay(item.homework.dueAt)}` : "Homework given"}
                                  </Link>
                                ) : item.canChange !== false && (
                                  <Link href={`/teacher/schedule/${item.id}/homework`} aria-label={`Give homework for ${item.title}`} className="mt-2 inline-block rounded-lg bg-[var(--ll-yellow)] px-3 py-1.5 text-[11px] font-semibold text-[var(--ll-bg)]">
                                    Give homework
                                  </Link>
                                ))}
                                {item.lessonPlan ? (
                                  <p className="mt-2 rounded-full bg-[var(--ll-yellow)]/15 px-2 py-0.5 text-[9px] text-[var(--ll-yellow)]">
                                    Plan attached
                                  </p>
                                ) : (
                                  planPicker(item.id, item.classId, item.contentId)
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {dueToday.map((row) => (
                        <Link key={row.id} href={`/teacher/homework/${row.id}`} className="mt-2 block rounded-lg border border-dashed border-[var(--ll-border-strong)] p-2 text-[11px] text-[var(--ll-text)] hover:border-[var(--ll-yellow)]">
                          <span className="block text-[var(--ll-yellow)]">Homework due</span>
                          <span className="block">{row.title}</span>
                          <span className="block text-[var(--ll-text-muted)]">{row.className}</span>
                        </Link>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
