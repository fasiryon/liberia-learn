"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const MESSAGES: Record<string, string> = {
  INVALID_REASON: "Write a short reason (up to 500 characters).",
  FORBIDDEN: "Only the class teacher or a school admin can excuse this.",
  NOT_FOUND: "This review no longer exists.",
  ALREADY_COMPLETED: "The learner already finished this review.",
  ALREADY_EXCUSED: "This review is already excused.",
  CONFLICT: "This review changed just now. Reload and try again.",
  LEARNER_LEFT_CLASS: "This learner left the class. The review stays as history and is not excused.",
};

/** D-RET excuse: the only teacher write. A reason is required; nothing else can be changed here. */
export function ExcuseForm({ itemId }: { itemId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" onClick={() => setOpen(true)} data-excuse-open={itemId}>Excuse…</button>;
  return <form data-excuse-form={itemId} onSubmit={async (event) => {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/teacher/retention/items/${encodeURIComponent(itemId)}/excuse`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const code = (await res.json().catch(() => null))?.error as string | undefined;
        setError((code && MESSAGES[code]) ?? "The excuse was not saved. Please try again.");
        return;
      }
      setOpen(false); setReason(""); router.refresh();
    } catch { setError("The excuse was not saved. Please try again."); }
    finally { setBusy(false); }
  }}>
    <label>Reason (required)
      <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required disabled={busy} />
    </label>
    <button type="submit" disabled={busy || reason.trim().length === 0}>Save excuse</button>
    <button type="button" onClick={() => { setOpen(false); setError(null); }} disabled={busy}>Cancel</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}
