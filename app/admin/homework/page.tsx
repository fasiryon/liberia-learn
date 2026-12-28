"use client";

import { useEffect, useMemo, useState } from "react";

type ClassRow = { id: string; name: string; subject: string; createdAt: string };
type HwRow = {
  id: string;
  classId: string;
  title: string;
  description: string | null;
  instructions: string | null;
  dueAt: string | null;
  createdAt: string;
  createdById: string;
};

export default function AdminHomeworkPage() {
  const [classes, setClasses] = useState<ClassRow[]>([]);
  const [classId, setClassId] = useState<string>("");
  const [rows, setRows] = useState<HwRow[]>([]);
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === classId),
    [classes, classId]
  );

  async function loadClasses() {
    setStatus("Loading classes...");
    const r = await fetch("/api/admin/classes", { cache: "no-store" });
    const j = await r.json();
    const list = (j?.classes ?? []) as ClassRow[];
    setClasses(list);
    if (!classId && list.length) setClassId(list[0].id);
    setStatus("");
  }

  async function loadHomework(cid: string) {
    if (!cid) return;
    setBusy(true);
    setStatus("Loading homework...");
    try {
      const _classId = (typeof classId === "string" && classId) ? classId : "";
if (!_classId) throw new Error("Missing classId");
const r = await fetch(`/api/homework?classId=${encodeURIComponent(_classId)}`, { cache: "no-store" });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error ?? "Failed");
      setRows((j?.homework ?? []) as HwRow[]);
      setStatus("");
    } catch (e: any) {
      setStatus(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    loadClasses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (classId) loadHomework(classId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId]);

  return (
    <main className="min-h-screen bg-[var(--ll-bg)] text-[var(--ll-text)]">
      <div className="max-w-3xl mx-auto px-4 py-8 sm:px-8">
        <h1 className="text-3xl font-bold">Homework</h1>
        <p className="text-[var(--ll-text-muted)] mt-1">See the homework that teachers gave each class.</p>

        <div className="mt-6 rounded-xl border border-[var(--ll-border)] bg-white/5 p-5 space-y-3">
          <label className="grid grid-cols-1 gap-1">
            <span className="text-sm text-[var(--ll-text)]/80">Class</span>
            <select
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              className="w-full min-w-0 rounded-xl bg-[var(--ll-surface)] border border-[var(--ll-border)] px-3 py-2"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.subject})
                </option>
              ))}
            </select>
          </label>

          <div className="text-xs text-[var(--ll-text-muted)]">
            Selected: {selectedClass ? `${selectedClass.name} (${selectedClass.subject})` : "--"}
          </div>

          <button
            onClick={() => loadHomework(classId)}
            disabled={busy || !classId}
            className="rounded-xl bg-[var(--ll-yellow)] hover:opacity-90 disabled:opacity-60 text-black font-semibold px-4 py-3"
          >
            {busy ? "..." : "Refresh"}
          </button>

          {status && (
            <div className="rounded-xl border border-[var(--ll-border)] bg-white/5 p-3 text-sm whitespace-pre-wrap">
              {status}
            </div>
          )}
        </div>

        <div className="mt-6 rounded-xl border border-[var(--ll-border)] bg-white/5 p-5">
          <div className="text-[var(--ll-text)]/80 font-semibold mb-2">Latest homework</div>

          {rows.length === 0 ? (
            <div className="text-[var(--ll-text-muted)] text-sm">No homework yet.</div>
          ) : (
            <div className="space-y-2">
              {rows.map((h) => (
                <div key={h.id} className="rounded-xl border border-[var(--ll-border)] bg-[var(--ll-surface)] p-3 text-sm">
                  <div className="text-[var(--ll-text)]/90 font-semibold">{h.title}</div>
                  {h.description && <div className="text-[var(--ll-text)]/70 mt-1">{h.description}</div>}
                  <div className="text-[var(--ll-text-muted)] text-xs mt-1">
                    {h.dueAt ? `Due ${new Date(h.dueAt).toLocaleDateString("en-GB", { dateStyle: "medium" })}` : "No due date"}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
