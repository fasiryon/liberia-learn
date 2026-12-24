"use client";

import { useState } from "react";
import {
  PROVISIONAL_LABEL,
  approveAiSuggestionRequest,
  overrideRequest,
  type GradeRequest,
  type HomeworkReviewRow,
} from "@/lib/gam/teacherReview";
import { markRefusalMessage } from "@/lib/gam/markMessages";

export type FormativeResponseRow = {
  id: string;
  studentName: string | null;
  sceneId: string;
  receivedAt: string;
  serverCheck?: unknown;
};
export type FormativePanel =
  | { state: "unavailable" }
  | { state: "error" }
  | { state: "ready"; label: string; responses: FormativeResponseRow[] };

type Props = {
  classId: string;
  canGradeOfficial: boolean;
  submissions: HomeworkReviewRow[];
  formative: FormativePanel;
  /** Reloads the authoritative submissions after a successful official save. */
  onSaved?: () => Promise<void> | void;
};

const pct = (n: number) => `${Math.round(n)}%`;
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" }) + " UTC" : "");

/** GAM G-3: the teacher's review of provisional AI homework scores and of formative practice for one class. */
export function TeacherReviewBoard({ classId, canGradeOfficial, submissions, formative, onSaved }: Props) {
  return (
    <div className="space-y-8" data-class-id={classId}>
      <section aria-labelledby="hw-review-heading" className="space-y-3">
        <h2 id="hw-review-heading" className="text-lg font-semibold">Homework</h2>
        {!canGradeOfficial && (
          <p className="rounded-lg border border-[var(--ll-border)] p-3 text-sm text-[var(--ll-text-muted)]">
            Only the class teacher or a school administrator can record the official mark.
          </p>
        )}
        {submissions.length === 0 ? (
          <p className="text-sm text-[var(--ll-text-muted)]">No homework submissions yet.</p>
        ) : (
          <ul className="space-y-3">
            {submissions.map((row) => (
              <SubmissionCard key={row.submissionId} row={row} canGradeOfficial={canGradeOfficial} onSaved={onSaved} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="formative-heading" className="space-y-3">
        <h2 id="formative-heading" className="text-lg font-semibold">Lesson practice</h2>
        {formative.state === "unavailable" && (
          <p className="text-sm text-[var(--ll-text-muted)]">Practice evidence is not enabled for this class.</p>
        )}
        {formative.state === "error" && (
          <p className="text-sm text-[var(--ll-text-muted)]">Practice evidence could not be loaded. Try again later.</p>
        )}
        {formative.state === "ready" && (
          <>
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--ll-text-muted)]">{formative.label}</p>
            {formative.responses.length === 0 ? (
              <p className="text-sm text-[var(--ll-text-muted)]">No practice recorded yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--ll-border)] rounded-lg border border-[var(--ll-border)]">
                {formative.responses.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span>{r.studentName ?? "Student"}</span>
                    <span className="font-mono text-xs">{r.sceneId}</span>
                    <span className="text-xs text-[var(--ll-text-muted)]">
                      {(r.serverCheck as { sceneComplete?: unknown } | null)?.sceneComplete === true ? "Scene complete" : "In progress"}
                    </span>
                    <span className="text-xs text-[var(--ll-text-muted)]">{when(r.receivedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function SubmissionCard({ row, canGradeOfficial, onSaved }: { row: HomeworkReviewRow; canGradeOfficial: boolean; onSaved?: Props["onSaved"] }) {
  const [overriding, setOverriding] = useState(false);
  const [score, setScore] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(build: () => GradeRequest) {
    setError(null);
    let request: GradeRequest;
    try { request = build(); } catch (e) { setError((e as Error).message); return; }
    setSaving(true);
    try {
      const res = await fetch(request.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request.body) });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        // Someone else recorded the mark first: show theirs instead of offering a second official write.
        if (res.status === 409 && data.code === "MARK_CHANGED") await onSaved?.();
        throw new Error(markRefusalMessage(data, "Could not save the mark."));
      }
      // Actions stay disabled until the authoritative list has reloaded with the recorded mark.
      await onSaved?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const canAct = canGradeOfficial && !row.official;
  return (
    <li className="rounded-xl border border-[var(--ll-border)] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="font-medium">{row.studentName ?? "Student"}</p>
          <p className="text-xs text-[var(--ll-text-muted)]">{row.homeworkTitle} · {when(row.submittedAt)}</p>
        </div>
        {row.official ? (
          <p className="text-sm font-semibold">Official: {pct(row.official.score)} <span className="font-normal text-[var(--ll-text-muted)]">(teacher)</span></p>
        ) : (
          <p className="text-sm text-[var(--ll-text-muted)]">Awaiting teacher mark</p>
        )}
      </div>

      {row.ai ? (
        <div className="mt-3 rounded-lg border border-dashed border-[var(--ll-border)] p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--ll-yellow)]">{PROVISIONAL_LABEL}</p>
          <p className="mt-1 text-sm">AI suggested score: <strong>{pct(row.ai.score)}</strong></p>
          {row.ai.feedback && <p className="mt-1 text-sm text-[var(--ll-text-muted)]">{row.ai.feedback}</p>}
        </div>
      ) : (
        <p className="mt-3 text-xs text-[var(--ll-text-muted)]">No AI suggestion for this submission.</p>
      )}
      {row.official?.notes && <p className="mt-2 text-sm">Teacher notes: {row.official.notes}</p>}

      {canAct && (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            {row.ai && (
              <button type="button" disabled={saving} onClick={() => send(() => approveAiSuggestionRequest(row))}
                className="rounded-lg bg-[var(--ll-yellow)] px-3 py-1.5 text-xs font-semibold text-[var(--ll-bg)] disabled:opacity-50">
                Approve AI suggestion
              </button>
            )}
            <button type="button" disabled={saving} onClick={() => setOverriding((v) => !v)}
              className="rounded-lg border border-[var(--ll-border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50">
              {row.ai ? "Override" : "Enter mark"}
            </button>
          </div>
          {overriding && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(() => overrideRequest(row, score, notes)); }}>
              <label className="text-xs">Score (%)
                <input type="number" min={0} max={100} value={score} onChange={(e) => setScore(e.target.value)} required
                  className="ml-1 w-20 rounded border border-[var(--ll-border)] bg-[var(--ll-bg)] px-2 py-1 text-sm" />
              </label>
              <label className="flex-1 text-xs">Notes
                <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000}
                  className="ml-1 w-full rounded border border-[var(--ll-border)] bg-[var(--ll-bg)] px-2 py-1 text-sm" />
              </label>
              <button type="submit" disabled={saving} className="rounded-lg bg-[var(--ll-yellow)] px-3 py-1.5 text-xs font-semibold text-[var(--ll-bg)] disabled:opacity-50">
                Save official mark
              </button>
            </form>
          )}
          {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
        </div>
      )}
    </li>
  );
}
