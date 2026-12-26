"use client";

import { useEffect, useState } from "react";

import { RefusedWorkText } from "@/components/student/RefusedWorkText";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";
import { getQueue } from "@/lib/offline-queue";
import { studentConflictMessage } from "@/lib/offline/conflictCopy";

type Item = { id: string; type?: string; entity?: string; status: string; payload?: Record<string, unknown>; conflict?: { resolutionHint?: string } | null };
const itemName = (item: Item) => (item.entity ?? item.type ?? "offline-item").replace(/-/g, " ");

export default function StudentOfflineStatusPage() {
  const [online, setOnline] = useState(true);
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    async function refresh() {
      setOnline(navigator.onLine);
      setItems(await getQueue());
    }

    refresh().catch(() => null);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
    };
  }, []);

  // Conflicts are kept, not retried: they are listed apart from work that is still waiting to sync.
  const conflicts = items.filter((item) => item.status === "conflict");
  const waiting = items.filter((item) => item.status !== "conflict");

  return (
    <main className="home" aria-labelledby="sync-heading">
      <header className="home-top"><h1 id="sync-heading">Was my work sent?</h1><p role="status">{online ? "You are online" : "You are offline"}</p></header>
      <div className="pages-stack">
        {conflicts.length > 0 && (
          <section className="home-panel" aria-labelledby="sync-kept" data-offline-conflicts="">
            <h2 id="sync-kept">Kept for your teacher</h2>
            <ul className="home-list">{conflicts.map((item) => (
              <li key={item.id} className="pages-note" data-conflict-hint={item.conflict?.resolutionHint}>
                <b>{itemName(item)}</b>: {studentConflictMessage(item.conflict?.resolutionHint)}
                <RefusedWorkText item={item} />
              </li>))}</ul>
          </section>
        )}
        {waiting.length > 0 ? (
          <section className="home-panel" aria-labelledby="sync-waiting">
            <h2 id="sync-waiting">Waiting to be sent: {waiting.length}</h2>
            <p>This work is safe on this device. It is sent when you are online.</p>
            <ul className="home-list">{waiting.map((item) => <li key={item.id} className="pages-note"><b>{itemName(item)}</b>: {item.status}</li>)}</ul>
          </section>
        ) : conflicts.length === 0 ? <p className="home-panel">All your work was sent.</p> : null}
      </div>
    </main>
  );
}
