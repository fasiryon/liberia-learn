"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type Given = { id: string; title: string; dueAt: string | null };
type Loaded = { homework: Given | null; questions: string[]; refusal: string | null; suggestedDueOn: string };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const small = "rounded-full bg-[var(--ll-silver-soft)] px-3 py-1.5 text-xs text-[var(--ll-silver)] disabled:opacity-60";

/** The teacher confirms a taught lesson's homework. The questions come from the lesson; the teacher only picks the due day. */
export function LessonHomework({ scheduledWorkId, lesson, startOpen = false }: { scheduledWorkId: string; lesson: string; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [dueOn, setDueOn] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const address = `/api/teacher/schedule/${scheduledWorkId}/homework`;

  const load = useCallback(async () => {
    setProblem(null);
    try {
      const res = await fetch(address, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) { setProblem(body.error ?? "The homework could not be loaded."); return; }
      setLoaded(body); setDueOn(body.suggestedDueOn);
    } catch { setProblem("The homework could not be loaded."); }
  }, [address]);
  useEffect(() => { if (open && !loaded) void load(); }, [open, loaded, load]);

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
    <div className="mt-2">
      <button type="button" className={small} aria-expanded={open} onClick={() => setOpen(!open)}>Homework</button>
      {open && (
        <section aria-label={`Homework for ${lesson}`} className="mt-2 space-y-2 text-xs text-[var(--ll-text)]">
          {problem && <p role="alert" className="text-[var(--ll-yellow)]">{problem}</p>}
          {!loaded && (problem ? <button type="button" className={small} onClick={() => void load()}>Try again</button> : <p>Loading...</p>)}
          {loaded?.homework ? (
            <p>
              <Link className="underline" href={`/teacher/homework/${loaded.homework.id}`}>Homework given</Link>
              {loaded.homework.dueAt && <>, due {day(loaded.homework.dueAt)}</>}
            </p>
          ) : loaded?.refusal ? <p>{loaded.refusal}</p> : loaded && (
            <>
              <ol className="list-decimal space-y-1 pl-4">{loaded.questions.map((question, index) => <li key={index}>{question}</li>)}</ol>
              <label className="block">
                Due day
                <input type="date" required value={dueOn} onChange={(event) => setDueOn(event.target.value)} className="mt-1 block w-full rounded border [color-scheme:dark] border-[var(--ll-border)] bg-[var(--ll-bg)] px-2 py-1.5" />
              </label>
              <button type="button" className="rounded-lg bg-[var(--ll-yellow)] px-3 py-1.5 text-xs font-semibold text-[var(--ll-bg)] disabled:opacity-60" disabled={saving || !dueOn} onClick={() => void give()}>{saving ? "Saving..." : "Give homework"}</button>
            </>
          )}
        </section>
      )}
    </div>
  );
}
