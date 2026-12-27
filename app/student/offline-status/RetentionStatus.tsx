"use client";
import { useEffect, useState } from "react";
import { detectAndSetActiveSessionPartition } from "@/lib/offline-session";
import { useRetentionOfflineContext } from "@/lib/retention/offlineContext";
import { RETENTION_OFFLINE_COPY as COPY } from "@/lib/retention/offlineCopy";
import { activateRetentionPartition, flushRetentionResponses, listRetentionResponses, retryRetentionResponse, RETENTION_OUTBOX_CHANGED,
  type RetentionOutboxRecord, type RetentionPartition } from "@/lib/retention/offlineOutbox";
import type { RetentionReceipt } from "@/lib/retention/offlineProtocol";

export type RetentionStatusState = Readonly<{ userId: string | null; loaded: boolean; attention: boolean }>;
type View = { id: string; state: RetentionOutboxRecord["state"]; operationId?: string };

export default function RetentionStatus({ onState }: { onState: (state: RetentionStatusState) => void }) {
  const context = useRetentionOfflineContext();
  const [snapshot, setSnapshot] = useState<{ userId: string | null; loaded: boolean; rows: View[]; unavailable: boolean }>({ userId: null, loaded: false, rows: [], unavailable: false });
  const [scope, setScope] = useState<RetentionPartition | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [refreshRequest, setRefreshRequest] = useState(0);
  useEffect(() => {
    let active = true;
    let generation = 0;
    onState({ userId: context.userId, loaded: false, attention: true });
    async function refresh() {
      const revision = ++generation;
      if (!context.userId || !context.schoolId) {
        if (active) { setSnapshot({ userId: context.userId, loaded: true, rows: [], unavailable: false }); onState({ userId: context.userId, loaded: true, attention: false }); }
        return;
      }
      try {
        const detected = await detectAndSetActiveSessionPartition();
        if (detected.userId !== context.userId || detected.schoolId !== context.schoolId) throw new Error("session_changed");
        const current = { userId: context.userId, schoolId: context.schoolId, deviceId: detected.deviceId };
        const local = await listRetentionResponses(current);
        const rows = new Map<string, View>(local.map(r => [r.receipt?.receiptId ?? r.request.operationId,
          { id: r.receipt?.receiptId ?? r.request.operationId, state: r.state, operationId: r.receipt ? undefined : r.request.operationId }]));
        if (context.enabled && navigator.onLine) {
          const response = await fetch("/api/student/retention/offline/submissions", { credentials: "include", cache: "no-store" });
          if (!response.ok || response.redirected) throw new Error("receipts_unavailable");
          const body = await response.json();
          if (body.scope?.userId !== context.userId || body.scope?.schoolId !== context.schoolId || !Array.isArray(body.receipts)) throw new Error("receipt_scope_changed");
          for (const receipt of body.receipts as RetentionReceipt[]) {
            if (!["PENDING_VERIFICATION", "RETENTION_RECORDED"].includes(receipt.outcome) || !receipt.receiptId) throw new Error("receipt_invalid");
            rows.set(receipt.receiptId, { id: receipt.receiptId, state: receipt.outcome });
          }
        }
        if (!active || revision !== generation) return;
        const values = [...rows.values()];
        setScope(current); setSnapshot({ userId: context.userId, loaded: true, rows: values, unavailable: false });
        onState({ userId: context.userId, loaded: true, attention: values.some(r => r.state !== "RETENTION_RECORDED") });
      } catch {
        if (active && revision === generation) {
          setSnapshot(s => s.userId === context.userId ? { ...s, unavailable: true }
            : { userId: context.userId, loaded: false, rows: [], unavailable: true });
          onState({ userId: context.userId, loaded: false, attention: true });
        }
      }
    }
    const update = () => { void refresh(); };
    update();
    window.addEventListener(RETENTION_OUTBOX_CHANGED, update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(RETENTION_OUTBOX_CHANGED) : null;
    if (channel) channel.onmessage = update;
    return () => { active = false; window.removeEventListener(RETENTION_OUTBOX_CHANGED, update); window.removeEventListener("online", update);
      window.removeEventListener("offline", update); channel?.close(); };
  }, [context.enabled, context.userId, context.schoolId, onState, refreshRequest]);

  async function retry(id: string) {
    if (!scope) return;
    setRetrying(id);
    try { await retryRetentionResponse(scope, id); await activateRetentionPartition(scope);
      if (navigator.onLine) await flushRetentionResponses(scope); }
    catch { setSnapshot(s => ({ ...s, unavailable: true })); }
    finally { setRetrying(null); }
  }
  if (!context.enabled && !context.userId) return null;
  const own = snapshot.userId === context.userId;
  const checkAgain = <button type="button" className="font-semibold underline" onClick={() => setRefreshRequest(n => n + 1)}>{COPY.retry}</button>;
  if (!own || !snapshot.loaded) return <div role="status" aria-live="polite"><p>{snapshot.unavailable ? COPY.unavailable : COPY.checking}</p>{snapshot.unavailable && checkAgain}</div>;
  if (!snapshot.rows.length && !snapshot.unavailable) return null;
  return <section aria-label="Saved reviews" role="status" aria-live="polite" className="space-y-3 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-bg)]/80 p-6">
    {snapshot.unavailable && <p>{COPY.unavailable} {checkAgain}</p>}
    <ul className="space-y-3">{snapshot.rows.map(row => {
      const pending = row.state === "PENDING_VERIFICATION", verified = row.state === "RETENTION_RECORDED";
      const refused = row.state === "REFUSED_RETAINED" || row.state === "AUTH_REQUIRED";
      return <li key={row.id} data-retention-status={row.state} className="rounded-xl border border-[var(--ll-border)] px-4 py-3 text-sm">
        <strong>{pending ? COPY.pending : verified ? COPY.verified : refused ? COPY.notSent : COPY.waiting}</strong>
        <p className="mt-1">{pending ? COPY.pendingBody : verified ? COPY.name : refused ? COPY.retryBody : COPY.kept}</p>
        {refused && row.operationId && <button type="button" className="mt-2 font-semibold underline" disabled={retrying !== null}
          onClick={() => { void retry(row.operationId!); }}>{retrying === row.operationId ? COPY.retrying : COPY.retry}</button>}
      </li>;
    })}</ul>
  </section>;
}
