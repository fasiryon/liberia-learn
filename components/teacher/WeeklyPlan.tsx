"use client";

import Link from "next/link";
import { useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Plan = { weekTitle: string; teacherNotes: string; days: Array<{ day: string; lessonTitle: string; contentId: string | null; objectives: string[]; suggestedActivities: string[]; estimatedMinutes: number }> };
type PlanClass = { id: string; name: string; gradeLevel: number | null };

/** Asks for a draft plan of this week for one class. The draft stays on this page only; nothing is saved or given to pupils. */
export function WeeklyPlan({ classes }: { classes: readonly PlanClass[] }) {
  const usable = classes.filter((row) => row.gradeLevel);
  const [classId, setClassId] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const chosen = usable.find((row) => row.id === classId) ?? usable[0];

  async function make() {
    if (!chosen) return;
    setBusy(true); setMessage(null);
    const monday = new Date(); monday.setDate(monday.getDate() - (monday.getDay() || 7) + 1);
    try {
      const response = await fetch("/api/teacher/lesson-plan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ classId: chosen.id, weekStartDate: monday.toISOString().slice(0, 10) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setPlan(result.plan as Plan);
      setMessage(`A draft for ${chosen.name}. Check it before you use it. It is not saved, so copy what you want to keep.`);
    } catch (cause) {
      setMessage(cause instanceof Error && cause.message ? cause.message : "The plan could not be made. Try again.");
    } finally { setBusy(false); }
  }

  if (!usable.length) return <p>No class with a grade is available for planning.</p>;
  return <div className="staff-plan">
    <div className="staff-plan-ask">
      {usable.length > 1 && <label>Class <select value={chosen?.id} onChange={(event) => setClassId(event.target.value)}>{usable.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <InteractiveButton onClick={() => void make()} disabled={busy} aria-busy={busy}>{busy ? "Writing a draft…" : "Draft this week's plan"}</InteractiveButton>
    </div>
    <p role="status">{message}</p>
    {plan && <><h3>{plan.weekTitle}</h3><ol className="home-list">{plan.days.map((day) => <li key={day.day}>
      <p><b>{day.day}: {day.contentId ? <Link href={`/teacher/lesson/${encodeURIComponent(day.contentId)}`}>{day.lessonTitle}</Link> : day.lessonTitle}</b> <small>{day.estimatedMinutes} minutes</small></p>
      <textarea aria-label={`Plan for ${day.day}`} rows={4} defaultValue={[...day.objectives.map((item) => `Objective: ${item}`), ...day.suggestedActivities.map((item) => `Activity: ${item}`)].join("\n")} />
    </li>)}</ol><textarea aria-label="Notes for the week" rows={4} defaultValue={plan.teacherNotes} /></>}
  </div>;
}
