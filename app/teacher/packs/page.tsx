"use client";

import { useEffect, useState } from "react";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";
import { DownloadPackButton } from "@/components/packs/DownloadPackButton";

type Pack = {
  id: string;
  weekStart: string;
  weekEnd: string;
  audience: string;
  status: string;
  blobUrl: string | null;
  sizeBytes: number | null;
  lessonCount: number | null;
  createdAt: string;
  completedAt: string | null;
  failureReason: string | null;
  expiresAt: string | null;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function weekLabel(start: string, end: string) {
  const s = new Date(start);
  const e = new Date(end);
  return `${s.toLocaleDateString("en-LR", { month: "short", day: "numeric" })} – ${e.toLocaleDateString("en-LR", { month: "short", day: "numeric", year: "numeric" })}`;
}

export default function TeacherPacksPage() {
  const [packs, setPacks] = useState<Pack[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    fetch("/api/packs/history", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d) => setPacks(d.packs ?? []))
      .catch(() => setProblem(true))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="home">
      <header className="home-top">
        <div><h1>Lessons without internet</h1><p>Download one week of lessons and sound in one file, for a classroom without a connection.</p></div>
        <DownloadPackButton audience="teacher" />
      </header>
      <section className="home-panel" aria-labelledby="packs-made">
        <h2 id="packs-made">Packs you made</h2>
        {loading ? <p role="status">Loading…</p> : problem ? <p role="alert">Your packs could not load. Check the connection and open this page again.</p>
          : packs.length === 0 ? <p>No packs yet. Use the download button to make the first one.</p>
          : <ul className="staff-list w-full">{packs.map((pack) => <li key={pack.id} className="home-row staff-row">
            <span><b>{weekLabel(pack.weekStart, pack.weekEnd)}</b><small>{[pack.lessonCount === null ? null : pack.lessonCount === 1 ? "1 lesson" : `${pack.lessonCount} lessons`, pack.sizeBytes ? formatBytes(pack.sizeBytes) : null, pack.expiresAt ? `Can be downloaded until ${new Date(pack.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : null].filter(Boolean).join(" · ")}</small></span>
            {pack.status === "ready" && pack.blobUrl ? <a className="pdv2-action staff-end" href={pack.blobUrl} download>Download</a>
              : <span className="staff-tag">{pack.status === "failed" ? `Not made${pack.failureReason ? `: ${pack.failureReason}` : ""}` : pack.status === "ready" ? "File is gone" : "Being made"}</span>}
          </li>)}</ul>}
      </section>
    </div>
  );
}
