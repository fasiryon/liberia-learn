"use client";

import { useEffect, useState } from "react";
import { DownloadPackButton } from "@/components/packs/DownloadPackButton";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";

type Pack = {
  id: string;
  weekStart: string;
  weekEnd: string;
  status: string;
  blobUrl: string | null;
  sizeBytes: number | null;
  lessonCount: number | null;
  createdAt: string;
  failureReason: string | null;
  expiresAt: string | null;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function weekLabel(start: string) {
  const s = new Date(start);
  return `Week of ${s.toLocaleDateString("en-LR", { month: "long", day: "numeric", year: "numeric" })}`;
}

export default function StudentPacksPage() {
  const [packs, setPacks] = useState<Pack[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    fetch("/api/packs/history", { cache: "no-store" })
      .then((r) => { if (!r.ok) throw new Error("packs"); return r.json(); })
      .then((d) => setPacks(d.packs ?? []))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  return (
    <main className="home" aria-labelledby="packs-heading">
      <header className="home-top"><div><h1 id="packs-heading">My Offline Packs</h1><p>Download this week&apos;s lessons and use them without internet.</p></div></header>
      <div className="pages-stack">
        <section className="home-panel" aria-label="This week"><DownloadPackButton audience="student" /></section>
        {loading ? <p className="home-panel" role="status">Loading your packs…</p>
          : failed ? <p className="home-panel home-late" role="alert">Your earlier packs could not load. Try again when you are online.</p>
          : packs.length === 0 ? <p className="home-panel">No packs yet. Use the button above to make your first one.</p>
          : <ul className="pages-list">{packs.map((pack) => <li key={pack.id} className="home-panel"><div className="pages-top">
            <div><b>{weekLabel(pack.weekStart)}</b><small>{pack.lessonCount != null ? `${pack.lessonCount} lessons` : "Lesson count not known"}{pack.sizeBytes ? `, ${formatBytes(pack.sizeBytes)}` : ""}</small></div>
            {pack.status === "ready" && pack.blobUrl ? <a className="pdv2-action" href={pack.blobUrl} download>Download</a>
              : pack.status === "failed" ? <span className="home-late">This pack failed</span> : null}</div></li>)}</ul>}
      </div>
    </main>
  );
}
