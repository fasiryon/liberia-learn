"use client";
// School-admin view/edit of the school's scheduling configuration (CoS P2-2). Reads and writes ONLY through
// /api/admin/timetable/schedule-config (tenant-scoped, audited); the server re-validates everything.
import { useEffect, useState } from "react";

type Rotation = { id: string; classIds: string[]; anchorDate: string; pattern: ("A" | "B")[]; nonInstructionalDates: string[] };
type Config = { version: "school-rotation/1.0.0"; schoolId: string; scheduleModel: "TRADITIONAL_45" | "BLOCK_90"; rotations: Rotation[]; closures?: string[] };
type Loaded = { status: "OK" | "NONE" | "UNREADABLE"; config: Config | null };

export default function ScheduleConfigPanel({ classNames }: { classNames: Record<string, string> }) {
  const [state, setState] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState("");

  async function load() {
    setError(null);
    const res = await fetch("/api/admin/timetable/schedule-config", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error ?? "Unable to load the scheduling configuration."); return; }
    setState({ status: data.status, config: data.config });
    setDraft((data.config?.closures ?? []).join(", "));
  }
  useEffect(() => { void load(); }, []);

  async function saveClosures() {
    if (!state?.config) return;
    setSaving(true); setError(null);
    // School-wide closures (every class, both models). Empty omits the field. INTERIM until D-RET SchoolClosure.
    const closures = draft.split(",").map((d) => d.trim()).filter(Boolean);
    const { closures: _previous, ...rest } = state.config;
    const config: Config = closures.length ? { ...rest, closures } : rest;
    const res = await fetch("/api/admin/timetable/schedule-config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ config }) });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) { setError(data.error === "invalid_schedule_config" ? "Those dates are not valid (use YYYY-MM-DD, each date once)." : data.error ?? "Save failed."); return; }
    await load();
  }

  return (
    <section data-schedule-config="" className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/70 p-6">
      <h2 className="text-lg font-semibold">School scheduling model</h2>
      {error && <p role="alert" className="mt-2 text-sm text-red-400">{error}</p>}
      {!state ? <p className="mt-2 text-sm text-[var(--ll-text-muted)]">Loading…</p>
        : state.status !== "OK" ? (
          <p role="status" data-schedule-config-status={state.status} className="mt-2 text-sm text-amber-300">
            {state.status === "NONE" ? "No scheduling configuration is set for this school." : "The scheduling configuration is unreadable (duplicated or invalid)."}
            {" "}Block-scheduled classes show no timetable until it is fixed.
          </p>
        ) : (
          <div className="mt-2 space-y-3 text-sm">
            <p data-schedule-model={state.config!.scheduleModel}>
              {state.config!.scheduleModel === "BLOCK_90" ? "A/B block schedule: 4 × 90-minute blocks" : "Traditional schedule: 8 × 45-minute periods"}
            </p>
            {state.config!.rotations.map((r) => (
              <div key={r.id} data-schedule-rotation={r.id} className="rounded-lg border border-[var(--ll-border)] p-3">
                <p>Classes: {r.classIds.map((id) => classNames[id] ?? id).join(", ")}</p>
                <p>Starts {r.anchorDate} · fortnight pattern {r.pattern.join(" ")}</p>
                {r.nonInstructionalDates.length > 0 && <p>Rotation-only exceptions: {r.nonInstructionalDates.join(", ")}</p>}
              </div>
            ))}
            <label className="block">
              <span className="text-xs text-[var(--ll-text-muted)]">
                School closure dates, comma-separated. Every class has no lessons on these days; a continuous A/B rotation does not advance.
              </span>
              <input data-school-closures="" className="mt-1 w-full rounded border border-[var(--ll-border)] bg-transparent p-2" value={draft}
                onChange={(e) => setDraft(e.target.value)} />
            </label>
            <button type="button" onClick={saveClosures} disabled={saving} className="rounded-lg bg-[var(--ll-yellow)] px-4 py-2 font-semibold text-black disabled:opacity-60">
              {saving ? "Saving…" : "Save closure dates"}
            </button>
            <p className="text-xs text-[var(--ll-text-muted)]">Changes are audited and make existing school-day release approvals stale until re-approved.</p>
          </div>
        )}
    </section>
  );
}
