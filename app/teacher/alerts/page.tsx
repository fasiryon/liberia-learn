"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

type AlertItem = {
  id: string;
  alertType: string;
  severity: string;
  reason: string;
  studentId: string | null;
  weakConcept: string | null;
  weakLesson: string | null;
  recommendedAction: string | null;
  action: {
    label: string;
    actionType: string;
    targetStudents: string[];
    targetClassId: string | null;
    evidence: string;
    status: "available" | "needs_review" | "unsupported";
    href: string | null;
  } | null;
  studentHref: string | null;
  createdAt: string;
};

type Filter = "all" | "active" | "reviewed" | "dismissed";

const FILTER_LABELS: Record<Filter, string> = {
  all: "All",
  active: "New",
  reviewed: "Looked at",
  dismissed: "Put away",
};

/** "low_mastery" reads "Low mastery". */
const plain = (code: string) => { const words = code.replace(/_/g, " ").toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };

export default function TeacherAlertsPage() {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [localDismissed, setLocalDismissed] = useState<Set<string>>(new Set());
  const [actionMessages, setActionMessages] = useState<Record<string, string>>({});
  const [draftedActions, setDraftedActions] = useState<Record<string, string>>({});
  const [executionStatus, setExecutionStatus] = useState<Record<string, string>>({});

  useEffect(() => {
    let current = true;
    setLoading(true);
    setProblem(null);
    setAlerts([]);
    const param = filter === "active" ? "" : `?filter=${filter}`;
    fetch(`/api/teacher/alerts${param}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d) => { if (current) setAlerts(d.alerts ?? []); })
      .catch(() => { if (current) setProblem("The alerts could not load. Check the connection and open this page again."); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [filter]);

  async function handleAction(alertId: string, action: "reviewed" | "dismissed") {
    setLocalDismissed((prev) => new Set([...prev, alertId]));
    setProblem(null);
    const response = await fetch("/api/teacher/alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alertId, action }),
    }).catch(() => null);
    if (response?.ok) return;
    setLocalDismissed((prev) => new Set([...prev].filter((id) => id !== alertId)));
    setProblem("That was not saved, so the alert is back in the list. Try again.");
  }

  async function handleTeacherAction(alert: AlertItem) {
    if (!alert.action || alert.action.status === "unsupported") return;
    setActionMessages((current) => ({ ...current, [alert.id]: "Getting it ready…" }));
    try {
      const response = await fetch("/api/teacher/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alertId: alert.id, actionType: alert.action.actionType }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "It could not be made ready. Try again.");
      if (data?.teacherActionId) {
        setDraftedActions((current) => ({ ...current, [alert.id]: data.teacherActionId }));
        setExecutionStatus((current) => ({ ...current, [alert.id]: "draft" }));
      }
      setActionMessages((current) => ({
        ...current,
        [alert.id]:
          alert.action?.status === "needs_review"
            ? "Ready. Check it, then choose “Do it now”."
            : "Ready. Choose “Do it now” to go on.",
      }));
    } catch (error: any) {
      setActionMessages((current) => ({
        ...current,
        [alert.id]: error?.message ?? "It could not be made ready. Try again.",
      }));
    }
  }

  async function handleExecute(alert: AlertItem) {
    const actionId = draftedActions[alert.id];
    if (!actionId) return;
    if (!confirm(`${alert.action?.label ?? "This"}: do it now?`)) return;
    setExecutionStatus((current) => ({ ...current, [alert.id]: "confirmed" }));
    setActionMessages((current) => ({ ...current, [alert.id]: "Working…" }));
    try {
      const response = await fetch("/api/teacher/actions/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionId }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error ?? "It was not done. Try again.");
      setExecutionStatus((current) => ({ ...current, [alert.id]: data.status ?? "executed" }));
      setActionMessages((current) => ({ ...current, [alert.id]: data.message ?? "Done." }));
    } catch (error: any) {
      setExecutionStatus((current) => ({ ...current, [alert.id]: "failed" }));
      setActionMessages((current) => ({ ...current, [alert.id]: error?.message ?? "It was not done. Try again." }));
    }
  }

  const highCount = alerts.filter(
    (a) => !localDismissed.has(a.id) && (a.severity === "high" || a.severity === "critical")
  ).length;

  const visible = alerts.filter((a) => !localDismissed.has(a.id));

  return (
    <div className="home">
      <header className="home-top"><div><h1>Alerts</h1><p>From the last 30 days.{highCount > 0 && ` ${highCount === 1 ? "1 needs" : `${highCount} need`} you soon.`}</p></div></header>
      <div className="staff-tools" role="group" aria-label="Which alerts">
        {(["all", "active", "reviewed", "dismissed"] as Filter[]).map((f) => <InteractiveButton key={f} aria-pressed={filter === f} onClick={() => { setLocalDismissed(new Set()); setFilter(f); }}>{FILTER_LABELS[f]}</InteractiveButton>)}
      </div>
      {problem && <div className="home-unsent" data-problem role="alert"><p>{problem}</p></div>}
      {loading ? <p role="status">Loading…</p> : visible.length === 0 ? !problem && <section className="home-panel"><p>{filter === "all" ? "No alerts in the last 30 days." : "No alerts here."}</p></section>
        : <ul className="staff-stack" data-testid="alerts-list">{visible.map((alert) => <li key={alert.id} data-testid="alert-card" className="home-panel">
          <div className="staff-top"><h2>{plain(alert.alertType)}</h2>{(alert.severity === "high" || alert.severity === "critical") && <span className="staff-tag">Needs you soon</span>}</div>
          <p>{alert.reason}</p>
          {alert.recommendedAction && <p><b>You could:</b> {alert.recommendedAction}</p>}
          <small>{new Date(alert.createdAt).toLocaleDateString("en-LR")}</small>
          {actionMessages[alert.id] && <p role="status">{actionMessages[alert.id]}</p>}
          <div className="staff-buttons">
            {draftedActions[alert.id] ? executionStatus[alert.id] !== "executed" && <InteractiveButton primary disabled={executionStatus[alert.id] === "confirmed"} onClick={() => handleExecute(alert)}>Do it now</InteractiveButton>
              : alert.action && alert.action.status !== "unsupported" && <InteractiveButton primary onClick={() => handleTeacherAction(alert)}>{alert.action.label}</InteractiveButton>}
            {alert.studentHref && <InteractiveButton href={alert.studentHref}>Open the student</InteractiveButton>}
            {filter !== "reviewed" && <InteractiveButton onClick={() => handleAction(alert.id, "reviewed")}>I have looked at it</InteractiveButton>}
            {filter !== "dismissed" && <InteractiveButton onClick={() => handleAction(alert.id, "dismissed")}>Put away</InteractiveButton>}
          </div>
        </li>)}</ul>}
    </div>
  );
}
