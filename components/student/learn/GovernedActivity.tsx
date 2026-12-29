"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { useStudentIdentity } from "@/components/student/StudentShellV2";
import { ageBand, subjectName, validGovernedAction, type GovernedLearningAction } from "./learnPresentation";
import { governedActionUrl, governedCacheKey, governedSubmitBody, retentionReviewOf, type RetentionReviewLabel } from "./governedReview";
import { useRetentionOfflineContext } from "@/lib/retention/offlineContext";
import { detectAndSetActiveSessionPartition } from "@/lib/offline-session";
import { cachedRetentionPackage, enqueueRetentionResponse, flushRetentionResponses, listRetentionResponses, releaseOnlineRetentionResponse, type RetentionPartition } from "@/lib/retention/offlineOutbox";
import { packageMatchesAction, prepareRetentionPackage, retentionOperationId, retentionPackageAction } from "@/lib/retention/offlineActivity";
import type { IssuedRetentionPackage } from "@/lib/retention/offlineTypes";
import { RETENTION_OFFLINE_VERSION } from "@/lib/retention/offlineProtocol";
import { RETENTION_OFFLINE_COPY } from "@/lib/retention/offlineCopy";
import { RECOVERY_COPY } from "@/lib/offline/recoveryCopy";

const FractionVisualizer = dynamic(() => import("@/components/toolkit/tools/FractionVisualizer"));
const NumberLine = dynamic(() => import("@/components/toolkit/tools/NumberLine"));

type LearnerState = { mastery: { level: string; observedScore: number | null }; confidence: { level: string } };
type Result = { correct: boolean; learnerState: LearnerState; support?: { hint: string | null; workedExample: string | null } };
type Status =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "none" }
  | { kind: "no-valid-resource" }
  | { kind: "signed-out" }
  | { kind: "restricted" }
  | { kind: "error"; message: string };

const legacyCacheKey = "governed-learning-action-v2";

// Storage can be absent or throw (private mode, shared devices); the cache is a
// read-only convenience partitioned per learner and never an evidence channel.
function cache(key: string | null, op: "get" | "set" | "remove", value?: string): string | null {
  try {
    localStorage.removeItem(legacyCacheKey);
    if (!key) return null;
    if (op === "get") return localStorage.getItem(key);
    if (op === "set") localStorage.setItem(key, value ?? "");
    else localStorage.removeItem(key);
  } catch { /* Unavailable storage leaves the online flow intact. */ }
  return null;
}

/**
 * The existing governed DIAGNOSTIC/PRACTICE activity, unchanged in authority:
 * the server chooses the action and item, the learner answers it here, and
 * submission carries the exact decision/session/item identity it was issued.
 * D-RET (founder 2026-11-14): with retentionItemId this is the learner's targeted review of one due item; the server
 * resolves and restricts it, and labels it (retentionReview). Without it, nothing changes.
 */
export function GovernedActivity({ retentionItemId }: { retentionItemId?: string } = {}) {
  const identity = useStudentIdentity();
  const offlineContext = useRetentionOfflineContext();
  const young = ageBand(identity.grade) === "young";
  const key = governedCacheKey(identity.userId && identity.schoolId ? `${legacyCacheKey}:${identity.schoolId}:${identity.userId}` : null, retentionItemId);
  const [review, setReview] = useState<RetentionReviewLabel | null>(null);
  const [action, setAction] = useState<GovernedLearningAction | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [cached, setCached] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [tool, setTool] = useState<string | null>(null);
  const [toolsUsed, setToolsUsed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [online, setOnline] = useState(true);
  const [offlinePackage, setOfflinePackage] = useState<{ scope: RetentionPartition; pkg: IssuedRetentionPackage } | null>(null);
  const [savedOffline, setSavedOffline] = useState<{ userId: string; itemId: string; outcome: string } | null>(null);
  const provisioned = offlinePackage?.scope.userId === identity.userId && offlinePackage.pkg.item.id === retentionItemId ? offlinePackage : null;
  const savedHere = savedOffline?.userId === identity.userId && savedOffline.itemId === retentionItemId ? savedOffline : null;
  const readOnly = cached && !provisioned;
  const offlineScope = useCallback(async (): Promise<RetentionPartition | null> => {
    if (!retentionItemId || !offlineContext.enabled || !identity.userId || !identity.schoolId) return null;
    const scope = await detectAndSetActiveSessionPartition();
    return scope.userId === identity.userId && scope.schoolId === identity.schoolId
      ? { userId: identity.userId, schoolId: identity.schoolId, deviceId: scope.deviceId } : null;
  }, [retentionItemId, offlineContext.enabled, identity.userId, identity.schoolId]);
  useEffect(() => { const update = () => setOnline(navigator.onLine); update();
    window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); }; }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setSubmitError(null);
    setStatus({ kind: "loading" });
    setOfflinePackage(null); setSavedOffline(null);
    const restoreSaved = async (scope: RetentionPartition, pkg: IssuedRetentionPackage) => {
      const stored = (await listRetentionResponses(scope)).find(r => r.request.packageId === pkg.id && r.request.packageIdentity === pkg.identity);
      if (stored) setSavedOffline({ userId: scope.userId, itemId: pkg.item.id, outcome: stored.receipt?.outcome ?? stored.state });
    };
    const reset = () => { setSelected(null); setResult(null); setTool(null); setToolsUsed([]); };
    try {
      const response = await fetch(governedActionUrl(retentionItemId), { cache: "no-store" });
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        setAction(null); setCached(false); reset(); setReview(null);
        setStatus(response.status === 401 ? { kind: "signed-out" } : response.status === 403 ? { kind: "restricted" } : { kind: "error", message: retentionItemId
          ? "This review isn't available now. It may be finished, excused or not due yet."
          : "Your learning activity is not available right now." });
        return;
      }
      if (!response.ok) throw new Error("unavailable");
      const data = await response.json();
      if (data?.available === false) {
        setAction(null); setCached(false); reset(); cache(key, "remove");
        setReview(null);
        setStatus(data.status === "NO_VALID_RESOURCE" || data.status === "RETENTION_REVIEW_NO_RESOURCE" ? { kind: "no-valid-resource" } : { kind: "none" });
        return;
      }
      if (!validGovernedAction(data)) throw new Error("malformed");
      if (retentionItemId && offlineContext.enabled) {
        try { const scope = await offlineScope(); const pkg = scope ? await prepareRetentionPackage(scope, retentionItemId, data) : null;
          if (scope && pkg) { await restoreSaved(scope, pkg); setOfflinePackage({ scope, pkg }); } } catch { /* The ordinary online path remains available; no offline-save promise. */ }
      }
      setAction(data); setCached(false); reset(); setReview(retentionItemId ? retentionReviewOf(data) : null); setStatus({ kind: "ready" });
      cache(key, "set", JSON.stringify(data));
    } catch {
      // Network or server failure only: show the learner's own last activity
      // read-only, never as something that can be submitted.
      let saved: GovernedLearningAction | null = null;
      try { const raw = cache(key, "get"); const parsed = raw ? JSON.parse(raw) : null; saved = validGovernedAction(parsed) ? parsed : null; } catch { saved = null; }
      if (!saved && retentionItemId && offlineContext.enabled) {
        try { const scope = await offlineScope(); const pkg = scope ? await cachedRetentionPackage(scope, retentionItemId) : null;
          if (pkg) { const restored = retentionPackageAction(pkg); if (validGovernedAction(restored)) saved = restored; } } catch { /* Do not invent a replacement activity. */ }
      }
      setAction(saved); setCached(saved != null); reset();
      if (saved && retentionItemId && offlineContext.enabled) {
        try { const scope = await offlineScope(); const pkg = scope ? await cachedRetentionPackage(scope, retentionItemId) : null;
          if (scope && packageMatchesAction(pkg, scope, retentionItemId, saved)) {
            await restoreSaved(scope, pkg); setOfflinePackage({ scope, pkg }); setReview(null); setStatus({ kind: "ready" }); return;
          } } catch { /* An unreadable package cannot authorize offline capture. */ }
      }
      setStatus({ kind: "error", message: saved
        ? "The learning service can't be reached. This is your last saved activity to review; reconnect to answer it."
        : "The learning service can't be reached, so your activity could not load." });
    } finally { setBusy(false); }
  }, [key, retentionItemId, offlineContext.enabled, offlineScope]);

  useEffect(() => { void load(); }, [load]);

  async function submit() {
    if (!action || selected === null || readOnly || savedHere || busy) return;
    setBusy(true);
    setSubmitError(null);
    let durable: { scope: RetentionPartition; operationId: string } | null = null;
    try {
      if (provisioned && retentionItemId) {
        const operationId = retentionOperationId();
        let clientClaimedCompletedAt: string;
        try { clientClaimedCompletedAt = new Date().toISOString(); } catch { clientClaimedCompletedAt = "clock-unavailable"; }
        await enqueueRetentionResponse(provisioned.scope, { contractVersion: RETENTION_OFFLINE_VERSION, operationId,
          packageId: provisioned.pkg.id, packageIdentity: provisioned.pkg.identity, deviceId: provisioned.scope.deviceId,
          answerIndex: selected, clientClaimedCompletedAt }, navigator.onLine && !cached);
        durable = { scope: provisioned.scope, operationId };
        setSavedOffline({ userId: identity.userId, itemId: retentionItemId, outcome: "LOCAL_PENDING" });
        if (!navigator.onLine || cached) return;
      }
      const response = await fetch(governedActionUrl(), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(governedSubmitBody(action, selected, toolsUsed, retentionItemId)),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(response.status === 409 ? "This attempt was already saved or the activity changed. Get your next activity to continue." :
        response.status === 400 ? "This activity expired. Get your next activity to continue." : "Your answer was not saved. Please try again.");
      setResult(data);
      cache(key, "remove");
      requestAnimationFrame(() => resultRef.current?.focus());
    } catch (cause) {
      if (!durable) setSubmitError(provisioned ? RETENTION_OFFLINE_COPY.saveUnavailable : cause instanceof Error && cause.message ? cause.message : "Your answer was not saved. Please try again.");
    } finally {
      if (durable) {
        try { await releaseOnlineRetentionResponse(durable.scope, durable.operationId);
          if (navigator.onLine) await flushRetentionResponses(durable.scope);
          const stored = (await listRetentionResponses(durable.scope)).find(r => r.request.operationId === durable!.operationId);
          if (stored?.receipt && retentionItemId) setSavedOffline({ userId: identity.userId, itemId: retentionItemId, outcome: stored.receipt.outcome });
        } catch { /* Original durable work remains; Offline Status can check it later. */ }
      }
      setBusy(false);
    }
  }

  const heading = action?.conceptLabel ?? (action ? `${subjectName(action.subject)} activity` : status.kind === "loading" ? "Finding your learning activity…" : status.kind === "none" ? "No activity is ready right now" : "Your learning activity is unavailable");
  const kindLabel = retentionItemId ? "Review" : action?.action.kind === "DIAGNOSTIC" ? (young ? "Show what you know" : "Check your understanding") : "Practice";

  return <section className="pdv2-hero pdv2-learn-current" aria-labelledby="current-learning-heading" aria-busy={status.kind === "loading"} data-state={action ? (cached ? "cached" : "ready") : status.kind}>
    <div className="pdv2-learn-current-main">
      <p className="pdv2-eyebrow">{retentionItemId ? "Review" : "Current learning"}</p>
      <h2 id="current-learning-heading">{heading}</h2>
      {provisioned && !online && !savedHere && <p role="status">{RETENTION_OFFLINE_COPY.offlineReady}</p>}
      {savedHere && <div role="status" aria-live="polite"><p>{savedHere.outcome === "PENDING_VERIFICATION" ? RETENTION_OFFLINE_COPY.pendingBody
        : savedHere.outcome === "RETENTION_RECORDED" ? RETENTION_OFFLINE_COPY.verified : RECOVERY_COPY.saved}</p>
        <a href="/student/offline-status" className="underline">Offline Status</a></div>}
      {review && !savedHere && !(provisioned && !online) && <p data-retention-review={review.state}>{review.state === "DUE"
        ? "This review is due now. Finishing it counts as a check that you still remember."
        : "This review is late. You can still practise it, but it no longer counts as a check that you remember."}</p>}
      {status.kind === "loading" && <p role="status">Loading your learning activity…</p>}
      {status.kind === "none" && <p>Your school has no ready activity for you here yet. Pick a unit or one of your classes below, or ask your teacher.</p>}
      {status.kind === "no-valid-resource" && <p>Your next activity can&apos;t be shown right now. Ask your teacher for your next step. Your assigned work is listed below.</p>}
      {status.kind === "signed-out" && <><p>Sign in again to see your learning activity.</p><div className="pdv2-hero-actions"><InteractiveButton primary href="/login">Sign in →</InteractiveButton></div></>}
      {status.kind === "restricted" && <p>This activity isn&apos;t available for your account. Ask your teacher.</p>}
      {status.kind === "error" && <p role="status" className="pdv2-learn-notice"><span className="pdv2-badge pdv2-badge-warn">{cached ? "Last saved · read-only" : "Unavailable"}</span> {status.message}</p>}
      {status.kind === "error" && <div className="pdv2-hero-actions"><InteractiveButton primary={!action} onClick={() => void load()} disabled={busy}>{busy ? "Checking…" : action ? "Reconnect and resume" : "Try again"}</InteractiveButton></div>}

      {action && <div className={`pdv2-learn-task ${young ? "pdv2-learn-task-young" : ""}`}>
        <p className="pdv2-meta">{subjectName(action.subject)} · Grade {action.grade} · {kindLabel}</p>
        <p>{action.action.reason}</p>
        {action.lessonHref && !result && <p><InteractiveButton href={action.lessonHref}>{young ? "Read the lesson" : "Read the lesson, then come back"} →</InteractiveButton></p>}
        <fieldset disabled={busy || !!result || readOnly || !!savedHere} className="pdv2-learn-options">
          <legend>{action.item.prompt}</legend>
          {action.item.options.map((option, index) => <label key={index} className="pdv2-learn-option">
            <input type="radio" name="governed-answer" checked={selected === index} onChange={() => setSelected(index)} />
            <span>{option}</span>
          </label>)}
        </fieldset>
        {submitError && <p role={retentionItemId ? "status" : "alert"} aria-live={retentionItemId ? "polite" : undefined} className="pdv2-error">{submitError}</p>}
        {!result && <div className="pdv2-hero-actions">
          <InteractiveButton primary onClick={submit} disabled={busy || readOnly || !!savedHere || selected === null} aria-busy={busy}>{busy ? "Saving…" : young ? "Check answer" : "Submit answer"}</InteractiveButton>
          {readOnly && <p className="pdv2-meta">Answering needs a connection. Nothing is saved on this device.</p>}
          {!readOnly && !savedHere && selected === null && <p className="pdv2-meta">Choose an answer first.</p>}
        </div>}
        {result && <div role="status" tabIndex={-1} ref={resultRef} className="pdv2-learn-result">
          <p className="pdv2-learn-result-title">{result.correct ? "✓ Correct. Well done." : "Answer saved. Keep learning."}</p>
          <p>Understanding: {result.learnerState.mastery.level.replaceAll("_", " ").toLowerCase()} · Evidence confidence: {result.learnerState.confidence.level.toLowerCase()}</p>
          <p className="pdv2-meta">This shows your learning evidence. It is not a school grade.</p>
          {result.support?.hint && <p><strong>Hint:</strong> {result.support.hint}</p>}
          {result.support?.workedExample && <p><strong>Worked example:</strong> {result.support.workedExample}</p>}
          <div className="pdv2-hero-actions">
            <InteractiveButton primary onClick={() => void load()} disabled={busy}>{young ? "Next" : "Get next activity"} →</InteractiveButton>
            <InteractiveButton href="/student/ai-tutor">Ask for help →</InteractiveButton>
          </div>
        </div>}
        {action.toolPolicy.allowed.length > 0 && <div className="pdv2-learn-tools">
          <h3>Tools you can use</h3>
          <div className="pdv2-support-actions">{action.toolPolicy.allowed.map((toolKey) => <InteractiveButton key={toolKey} aria-expanded={tool === toolKey}
            onClick={() => { setTool(tool === toolKey ? null : toolKey); if (!result) setToolsUsed((used) => used.includes(toolKey) ? used : [...used, toolKey]); }}>
            {toolKey.replaceAll("_", " ")}</InteractiveButton>)}</div>
          {tool === "fraction_strips" && <FractionVisualizer onClose={() => setTool(null)} />}
          {tool === "number_line" && <NumberLine onClose={() => setTool(null)} />}
        </div>}
      </div>}
    </div>
  </section>;
}
