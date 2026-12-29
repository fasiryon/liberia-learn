"use client";
import { useEffect } from "react";
import { detectAndSetActiveSessionPartition } from "@/lib/offline-session";
import { activateRetentionPartition, flushRetentionResponses, RETENTION_OUTBOX_CHANGED, type RetentionPartition } from "@/lib/retention/offlineOutbox";

/** Transport only. T1's learner/teacher UI consumes the durable pending
 * receipts; this component never announces generic academic completion. */
export default function RetentionOfflineManager({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled) { void activateRetentionPartition(null).catch(() => null); return; }
    let disposed = false;
    let scope: RetentionPartition | null = null;
    let active = false;
    const flush = async () => {
      if (disposed || active || !scope || !navigator.onLine) return;
      active = true;
      try { await flushRetentionResponses(scope); } catch { /* storage failure retains the original record */ }
      finally { active = false; }
    };
    const wake = () => {
      void flush();
      void navigator.serviceWorker?.ready.then(registration => {
        const sync = (registration as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }).sync;
        return sync?.register("dret-retention-sync");
      }).catch(() => null);
    };
    void detectAndSetActiveSessionPartition().then(async partition => {
      if (disposed || !partition.userId || partition.schoolId === "unknown-school") return;
      scope = { userId: partition.userId, schoolId: partition.schoolId, deviceId: partition.deviceId };
      await activateRetentionPartition(scope);
      if (!disposed) wake();
    }).catch(() => null);
    window.addEventListener("online", wake);
    window.addEventListener(RETENTION_OUTBOX_CHANGED, wake);
    const visible = () => { if (document.visibilityState === "visible") wake(); };
    document.addEventListener("visibilitychange", visible);
    return () => { disposed = true; window.removeEventListener("online", wake);
      window.removeEventListener(RETENTION_OUTBOX_CHANGED, wake); document.removeEventListener("visibilitychange", visible); };
  }, [enabled]);
  return null;
}
