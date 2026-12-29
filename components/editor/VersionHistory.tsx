"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Version = {
  id: string;
  bodyHtml: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  author: { id: string; name: string | null } | null;
};

interface VersionHistoryProps {
  lessonId: string;
  onRestore: (bodyHtml: string) => void;
}

export function VersionHistory({ lessonId, onRestore }: VersionHistoryProps) {
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    fetch(`/api/teacher/lessons/${lessonId}/versions`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((data) => setVersions(data.versions ?? []))
      .catch(() => setError("Failed to load versions"))
      .finally(() => setLoading(false));
  }, [open, lessonId]);

  function wordCount(html: string) {
    return html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;
  }

  return (
    <section className="home-panel">
      <InteractiveButton aria-expanded={open} onClick={() => setOpen((v) => !v)}>Earlier versions</InteractiveButton>
      {open && <>
        {loading && <p role="status">Loading...</p>}
        {error && <p role="alert">{error}</p>}
        {!loading && !error && versions.length === 0 && <p>No saved versions yet.</p>}
        <ul className="staff-list">{versions.map((v) => <li key={v.id} className="home-row staff-row">
          <span><b>{new Date(v.createdAt).toLocaleString("en-LR")}</b><small>{v.author?.name ?? "Unknown"} · {wordCount(v.bodyHtml)} words</small></span>
          <InteractiveButton onClick={() => onRestore(v.bodyHtml)}>Restore</InteractiveButton>
        </li>)}</ul>
      </>}
    </section>
  );
}
