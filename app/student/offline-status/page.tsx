"use client";

import { useCallback, useEffect, useState } from "react";
import RetentionStatus, { type RetentionStatusState } from "./RetentionStatus";
import { useRetentionOfflineContext } from "@/lib/retention/offlineContext";

import { RefusedWorkText } from "@/components/student/RefusedWorkText";
import "@/components/student/StudentHome.css";
import "@/components/student/StudentPages.css";
import { getQueue, retryFailedOperations, subscribeToQueueChanges } from "@/lib/offline-queue";
import { flushSubmissionQueue } from "@/lib/offline/flushQueue";
import { learnerItemLabel, studentConflictMessage } from "@/lib/offline/conflictCopy";
import { RECOVERY_COPY } from "@/lib/offline/recoveryCopy";

type Item = { id: string; type?: string; entity?: string; status: string; payload?: Record<string, unknown>; conflict?: { resolutionHint?: string } | null };

export default function StudentOfflineStatusPage() {
  const [online, setOnline] = useState(true);
  const retentionContext = useRetentionOfflineContext();
  const [retentionState, setRetentionState] = useState<RetentionStatusState>({ userId: null, loaded: false, attention: true });
  const retentionChanged = useCallback((state: RetentionStatusState) => { setRetentionState(state); }, []);
  const [items, setItems] = useState<Item[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const queue = await getQueue();
      if (!active) return;
      setOnline(navigator.onLine);
      setItems(queue);
      setLoaded(true);
    }

    const update = () => { if (active) void refresh().catch(() => null); };
    update();
    const unsubscribe = subscribeToQueueChanges(update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Conflicts are kept, not retried: they are listed apart from work that is still waiting to sync.
  const conflicts = items.filter((item) => item.status === "conflict");
  const failed = items.filter((item) => item.status === "failed");
  const waiting = items.filter((item) => item.status !== "conflict" && item.status !== "failed");

  async function retry(id: string) {
    setRetrying(id);
    setRetryError(null);
    try {
      await retryFailedOperations([id]);
      if (navigator.onLine) {
        const result = await flushSubmissionQueue();
        if (result.failed > 0) setRetryError(RECOVERY_COPY.stillNotSent);
      }
      setItems(await getQueue());
    } catch {
      setRetryError(RECOVERY_COPY.couldNotSend);
    } finally {
      setRetrying(null);
    }
  }

  return (
    <main className="home" aria-labelledby="sync-heading">
      <header className="home-top"><h1 id="sync-heading">Was my work sent?</h1><p role="status">{online ? "You are online" : "You are offline"}</p></header>
      <div className="pages-stack">
        <RetentionStatus onState={retentionChanged} />
        <div role="status" aria-live="polite" aria-atomic="false" className="pages-stack">
          {conflicts.length > 0 && (
            <section className="home-panel" aria-labelledby="sync-kept" data-offline-conflicts="">
              <h2 id="sync-kept">Kept for your teacher</h2>
              <ul className="home-list">{conflicts.map((item) => (
                <li key={item.id} className="pages-note" data-conflict-hint={item.conflict?.resolutionHint}>
                  <b>{learnerItemLabel(item)}</b>: {studentConflictMessage(item.conflict?.resolutionHint)}
                  <RefusedWorkText item={item} />
                </li>))}</ul>
            </section>
          )}
          {failed.length > 0 && (
            <section className="home-panel" aria-label={RECOVERY_COPY.notSent}>
              <h2 className="text-sm font-semibold">{RECOVERY_COPY.notSent}</h2>
              <p className="mt-2 text-sm">{RECOVERY_COPY.couldNotSend}</p>
              <ul className="home-list">
                {failed.map((item) => (
                  <li key={item.id} className="pages-note">
                    {learnerItemLabel(item)}. {RECOVERY_COPY.savedOnDevice}{" "}
                    <button type="button" className="font-semibold underline" disabled={retrying !== null} onClick={() => { void retry(item.id); }}>
                      {retrying === item.id ? RECOVERY_COPY.retrying : RECOVERY_COPY.retry}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {retryError && <p>{retryError}</p>}

          {!loaded && <p>{RECOVERY_COPY.checking}</p>}
          {waiting.length > 0 ? (
            <section className="home-panel" aria-labelledby="sync-waiting">
              <h2 id="sync-waiting">{RECOVERY_COPY.waiting}: {waiting.length}</h2>
              <p>This work is safe on this device. It is sent when you are online.</p>
              <ul className="home-list">{waiting.map((item) => <li key={item.id} className="pages-note"><b>{learnerItemLabel(item)}</b>: {RECOVERY_COPY.savedOnDevice}</li>)}</ul>
            </section>
          ) : loaded && conflicts.length === 0 && failed.length === 0 && retentionState.loaded && !retentionState.attention && retentionState.userId === retentionContext.userId ? (
            <p className="home-panel">{RECOVERY_COPY.sent}</p>
          ) : null}
        </div>
      </div>
    </main>
  );
}
