"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Given = { id: string; title: string; dueAt: string | null };
type Lesson = { title: string; className: string; scheduledDate: string; startTime: string | null; endTime: string | null };
type Loaded = { lesson: Lesson; homework: Given | null; questions: string[]; refusal: string | null; suggestedDueOn: string; outdatedLabs?: { labId: string; title: string }[] };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const lessonLine = (lesson: Lesson) => [lesson.className, day(lesson.scheduledDate), [lesson.startTime, lesson.endTime].filter(Boolean).join(" - ")].filter(Boolean).join(", ");

/** The teacher confirms a taught lesson's homework. The questions come from the lesson; the teacher only picks the due day. */
export function LessonHomework({ scheduledWorkId }: { scheduledWorkId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [dueOn, setDueOn] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const address = `/api/teacher/schedule/${encodeURIComponent(scheduledWorkId)}/homework`;

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const res = await fetch(address, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) { setProblem(body.error ?? "The homework could not be loaded."); return; }
      setLoaded(body); setDueOn(body.suggestedDueOn);
    } catch { setProblem("The homework could not be loaded."); }
  }, [address]);
  useEffect(() => { void load(); }, [load]);

  /** Puts today's version of the lab on the lesson. Pupils' work in the old version is kept. */
  async function renew(labId: string) {
    setSaving(true); setProblem(null);
    try {
      const res = await fetch(address.replace(/homework$/, "lab"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labId }) });
      if (res.ok) await load();
      else setProblem((await res.json()).error ?? "The lab could not be changed. Try again.");
    } catch { setProblem("No connection. The lab was not changed. Try again."); }
    setSaving(false);
  }

  async function give() {
    setSaving(true); setProblem(null);
    try {
      const res = await fetch(address, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dueOn }) });
      const body = await res.json();
      if (res.ok) setLoaded((before) => before && { ...before, homework: body.homework });
      else setProblem(body.error ?? "The homework could not be saved. Try again.");
    } catch { setProblem("No connection. The homework was not confirmed. Try again."); }
    setSaving(false);
  }

  return (
    <div className="space-y-4 text-sm">
      {problem && <p role="alert" className="text-[var(--ll-yellow)]">{problem}</p>}
      {!loaded && (problem
        ? <button type="button" className="rounded-lg border border-[var(--ll-border-strong)] px-4 py-2" onClick={() => void load()}>Try again</button>
        : <p role="status">Loading...</p>)}
      {loaded && (
        <div>
          <h2 className="text-lg font-semibold">{loaded.lesson.title}</h2>
          <p className="text-[var(--ll-text-muted)]">{lessonLine(loaded.lesson)}</p>
        </div>
      )}
      {loaded?.outdatedLabs?.map((lab) => (
        <div key={lab.labId} className="rounded-lg border border-[var(--ll-border-strong)] p-3">
          <p>The lab &quot;{lab.title}&quot; has a new version, and this lesson still names the old one. Until you change it, pupils cannot open the lab from this lesson and it gives no homework questions. Work they did in the old version is kept.</p>
          <button type="button" className="mt-2 rounded-lg border border-[var(--ll-border-strong)] px-4 py-2 disabled:opacity-60" disabled={saving} onClick={() => void renew(lab.labId)}>Use the new version</button>
        </div>
      ))}
      {loaded?.homework ? (
        <p role="status">
          Homework given{loaded.homework.dueAt && <>, due {day(loaded.homework.dueAt)}</>}.{" "}
          <Link className="underline" href={`/teacher/homework/${loaded.homework.id}`}>Open the homework</Link>
        </p>
      ) : loaded?.refusal ? <p>{loaded.refusal}</p> : loaded && (
        <>
          <ol className="list-decimal space-y-2 pl-5">{loaded.questions.map((question, index) => <li key={index}>{question}</li>)}</ol>
          <label className="block max-w-xs">
            Due day
            <input type="date" required value={dueOn} onChange={(event) => setDueOn(event.target.value)} className="mt-1 block w-full rounded-lg border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 [color-scheme:dark]" />
          </label>
          <button type="button" className="rounded-lg bg-[var(--ll-yellow)] px-4 py-2 font-semibold text-[var(--ll-bg)] disabled:opacity-60" disabled={saving || !dueOn} onClick={() => void give()}>{saving ? "Saving..." : "Give homework"}</button>
        </>
      )}
    </div>
  );
}
