/** The text of offline homework the server did not accept, so the student can copy it and send it again. */
export function RefusedWorkText({ item }: { item: { type?: string; payload?: Record<string, unknown> } }) {
  const text = item.type === "assignment-submission" ? item.payload?.content : null;
  if (typeof text !== "string" || !text.trim()) return null;
  return (
    <label className="mt-3 block text-xs text-[var(--ll-text-muted)]">
      Your saved text
      <textarea
        readOnly
        rows={6}
        value={text}
        className="mt-1 block w-full rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)] px-3 py-3 text-sm text-[var(--ll-text)]"
      />
    </label>
  );
}
