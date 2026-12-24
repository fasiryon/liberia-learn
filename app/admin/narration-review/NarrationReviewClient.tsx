"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { HeldLesson, HeldPart, NarrationAction } from "@/lib/audio/narrationReview";

const PROBLEMS: Record<string, string> = {
  narration_not_a_listener: "Your account can't approve recordings.",
  narration_clip_changed: "This recording was replaced. Refresh the page and listen to the new one.",
  narration_lesson_changed: "The lesson's words changed, so this recording can't be used.",
  narration_spelling_changed: "The spelling changed after this was recorded, so it needs a new recording.",
  narration_not_waiting: "Someone already decided on this recording. Refresh the page.",
  narration_rerecord_off: "New recordings are switched off.",
};
const button = "min-h-11 rounded-lg px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-500 disabled:cursor-not-allowed disabled:opacity-50";
const quiet = `${button} border border-[var(--ll-border)]`;

/** The lesson's words, with each special name marked. */
function Words({ part }: { part: HeldPart }) {
  const terms = part.names.map((n) => n.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pieces = terms.length ? part.text.split(new RegExp(`(${terms.join("|")})`, "gi")) : [part.text];
  return <p className="max-h-72 overflow-y-auto whitespace-pre-line leading-relaxed" tabIndex={0} role="region" aria-label="Words the recording should say">
    {pieces.map((piece, i) => (i % 2 ? <mark key={i} className="rounded bg-amber-200 px-1 text-black">{piece}</mark> : piece))}</p>;
}

type Send = (action: NarrationAction, part: HeldPart, note?: string) => Promise<void>;
function PartCard({ part, busy, canRerecord, send }: { part: HeldPart; busy: boolean; canRerecord: boolean; send: Send }) {
  const [heard, setHeard] = useState(false), [broken, setBroken] = useState(false), [note, setNote] = useState("");
  const id = `note-${part.assetSha256.slice(0, 12)}-${part.partNumber}`;
  return (
    <li className="space-y-4 border-t border-[var(--ll-border)] pt-4">
      <h3 className="font-semibold">Part {part.partNumber}</h3>
      {part.names.length > 0 && <div className="text-sm"><p className="font-medium">Listen for these words</p>
        <ul className="mt-1 list-disc pl-5">{part.names.map((n) => <li key={n.term}><strong>{n.term}</strong>{n.say ? `: should sound like “${n.say}”` : ": nobody has agreed how to say this yet"}</li>)}</ul></div>}
      {part.differences.length > 0 && <div className="text-sm"><p className="font-medium">The automatic check heard something different</p>
        <ul className="mt-1 list-disc pl-5">{part.differences.slice(0, 8).map((d, i) => <li key={i}>Lesson: “{d.expected || "nothing"}”. Heard: “{d.heard || "nothing"}”.</li>)}</ul></div>}
      <audio controls preload="none" src={part.storageUrl} className="w-full" aria-label={`Recording of part ${part.partNumber}`} onEnded={() => setHeard(true)} onError={() => setBroken(true)} />
      {broken && <p role="alert" className="text-sm">This recording won&apos;t play. Check your connection and refresh the page.</p>}
      <Words part={part} />
      {part.state === "WAITING" ? <>
        <label htmlFor={id} className="block text-sm">If something sounds wrong, what was it? (optional)
          <input id={id} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className="mt-1 block min-h-11 w-full rounded-lg border border-[var(--ll-border)] bg-transparent px-3" /></label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={`${button} bg-teal-700 text-white`} disabled={busy || !heard} onClick={() => send("APPROVE", part)}>Approve</button>
          <button type="button" className={quiet} disabled={busy} onClick={() => send("REJECT", part, note)}>Reject</button>
          {!heard && <p className="text-sm text-[var(--ll-text-muted)]">Listen to the end to approve.</p>}
        </div></> : <div className="space-y-3 text-sm">
        <p>{part.state === "REJECTED" ? `You or another listener rejected this recording.${part.note ? ` Reason: ${part.note}` : ""}` : "The spelling changed after this was recorded, so it can't be approved."}</p>
        <div className="flex flex-wrap items-center gap-3">
          {part.state === "REJECTED" && <button type="button" className={quiet} disabled={busy} onClick={() => send("UNDO", part)}>Undo reject</button>}
          <button type="button" className={quiet} disabled={busy || !canRerecord} onClick={() => send("RERECORD", part)}>Make a new recording</button>
          {!canRerecord && <p className="text-[var(--ll-text-muted)]">New recordings cost money and are switched off.</p>}
        </div></div>}
    </li>
  );
}

export function NarrationReviewClient({ total, lessons, canRerecord }: { total: number; lessons: HeldLesson[]; canRerecord: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [last, setLast] = useState<{ audioId: string; part: HeldPart } | null>(null);
  async function decide(audioId: string, action: NarrationAction, part: HeldPart, note?: string) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/narration-review", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioId, partNumber: part.partNumber, assetSha256: part.assetSha256, action, ...(note?.trim() ? { note: note.trim() } : {}) }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) { setMessage(PROBLEMS[body.error] ?? "Your decision wasn't saved. Try again."); return; }
      setLast(action === "APPROVE" ? { audioId, part } : null);
      setMessage(action === "APPROVE" ? (body.released ? "Approved. Students can now hear this lesson." : "Approved. The lesson's other parts still need a decision.")
        : action === "REJECT" ? "Rejected. Students won't hear it." : action === "UNDO" ? "Undone. The recording is waiting again." : "A new recording has been requested.");
      router.refresh();
    } catch { setMessage("Your decision wasn't saved. Check your connection and try again."); }
    finally { setBusy(false); }
  }
  return (
    <div className="space-y-6">
      <div role="status" className={`sticky top-2 z-10 flex min-h-11 flex-wrap items-center gap-3 rounded-lg text-sm ${message ? "border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-2 shadow" : ""}`}>{message && <p>{message}</p>}
        {last && <button type="button" className={quiet} disabled={busy} onClick={() => decide(last.audioId, "UNDO", last.part)}>Undo approve</button>}</div>
      {!lessons.length ? <p className="rounded-xl border border-[var(--ll-border)] p-4">No recordings are waiting for you.</p>
        : <p className="text-sm">{total === 1 ? "1 lesson is" : `${total} lessons are`} on hold{total > lessons.length ? `. Showing ${lessons.length}, with those you can decide on first` : ""}.</p>}
      {lessons.map((lesson) => (
        <section key={lesson.audioId} className="space-y-4 rounded-xl border border-[var(--ll-border)] p-4">
          <h2 className="text-lg font-semibold">{lesson.title} <span className="block text-sm font-normal text-[var(--ll-text-muted)]">Grade {lesson.grade}, {lesson.subject.replaceAll("_", " ").toLowerCase()}</span></h2>
          {lesson.lessonChanged ? <p className="text-sm">The lesson&apos;s words changed after this was recorded, so it can&apos;t be approved.</p>
            : <ul className="space-y-4">{lesson.parts.map((part) => <PartCard key={part.assetSha256 + part.partNumber} part={part} busy={busy} canRerecord={canRerecord} send={(action, p, note) => decide(lesson.audioId, action, p, note)} />)}</ul>}
        </section>
      ))}
    </div>
  );
}
