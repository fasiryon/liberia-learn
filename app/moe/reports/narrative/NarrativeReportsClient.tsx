"use client";

import { useEffect, useState } from "react";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type ReportListItem = {
  id: string;
  scope: string;
  scopeId: string | null;
  periodType: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  createdAt: string;
};

type ReportDetail = ReportListItem & {
  narrativeText: string;
  dataSnapshot: unknown;
  changesSummary: Array<{ metric: string; direction: string; magnitude: number; significance: string }> | null;
};

type NarrativeReportsClientProps = {
  districts: Array<{ id: string; name: string }>;
  schools: Array<{ id: string; name: string }>;
  isPlatformAdmin: boolean;
};

function formatScopeLabel(
  report: ReportListItem,
  districts: Array<{ id: string; name: string }>,
  schools: Array<{ id: string; name: string }>
): string {
  if (report.scope === "national") return "All of Liberia";
  if (report.scope === "district") {
    return districts.find((d) => d.id === report.scopeId)?.name ?? "A district";
  }
  return schools.find((s) => s.id === report.scopeId)?.name ?? "A school";
}

export default function NarrativeReportsClient({ districts, schools, isPlatformAdmin }: NarrativeReportsClientProps) {
  const [reports, setReports] = useState<ReportListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<ReportDetail | null>(null);
  const [runStatus, setRunStatus] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const [scope, setScope] = useState<"national" | "district" | "school">("national");
  const [scopeId, setScopeId] = useState("");
  const [periodType, setPeriodType] = useState<"monthly" | "quarterly">("monthly");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");

  async function loadReports() {
    setLoading(true);
    try {
      const res = await fetch("/api/moe/narrative-reports"), data = res.ok ? await res.json() : null;
      if (!Array.isArray(data?.reports)) throw new Error("unavailable");
      setReports(data.reports); setFailed(false);
    } catch { setFailed(true); } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReports();
  }, []);

  async function viewReport(id: string) {
    setRunStatus(null);
    const data = await fetch(`/api/moe/narrative-reports/${id}`).then((res) => (res.ok ? res.json() : null)).catch(() => null);
    if (data?.report) setSelected(data.report); else setRunStatus("The report could not open. Try again.");
  }

  async function generateReport() {
    setRunning(true);
    setRunStatus(null);
    try {
      const res = await fetch("/api/admin/agents/moe-narrative-report/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          scopeId: scope === "national" ? undefined : scopeId,
          periodType,
          periodStart,
          periodEnd,
        }),
      });
      const data = await res.json();
      setRunStatus(res.ok ? "The report is in the list below." : data.error ?? "The report could not be made.");
      await loadReports();
    } catch { setRunStatus("The report could not be made. Try again."); } finally {
      setRunning(false);
    }
  }

  const day = (value: string) => new Date(value).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
  const places = scope === "district" ? districts : scope === "school" ? schools : null;
  return <div className="home" aria-busy={loading}><header className="parent-top"><h1>Written reports</h1><p>Every report is a draft made from the figures. Read all of it before you use it. Nothing is sent on its own.</p></header><div className="parent-stack">
    {isPlatformAdmin && <section className="home-panel" aria-labelledby="make-heading"><h2 id="make-heading">Make a report</h2><div className="ministry-actions">
      <label>About<select value={scope} onChange={(event) => { setScope(event.target.value as typeof scope); setScopeId(""); }}><option value="national">All of Liberia</option><option value="district">One district</option><option value="school">One school</option></select></label>
      {places && <label>{scope === "district" ? "District" : "School"}<select value={scopeId} onChange={(event) => setScopeId(event.target.value)}><option value="">Choose one</option>{places.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
      <label>Covers<select value={periodType} onChange={(event) => setPeriodType(event.target.value as typeof periodType)}><option value="monthly">A month</option><option value="quarterly">Three months</option></select></label>
      <label>First day<input type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} /></label><label>Last day<input type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} /></label>
      <InteractiveButton primary disabled={running || !periodStart || !periodEnd || (scope !== "national" && !scopeId)} onClick={() => void generateReport()}>{running ? "Making the report…" : "Make the report"}</InteractiveButton></div></section>}
    {runStatus && <p role="status" className="home-unsent">{runStatus}</p>}
    <section className="home-panel" aria-labelledby="drafts-heading"><h2 id="drafts-heading">Drafts</h2>{loading ? <p role="status">Loading the reports…</p> : failed ? <><p role="alert">The reports could not load.</p><InteractiveButton onClick={() => void loadReports()}>Try again</InteractiveButton></> : !reports.length ? <p>No report has been made yet.</p> : <ul className="home-list">{reports.map((row) => <li key={row.id}><div className="home-row"><span><b>{formatScopeLabel(row, districts, schools)}</b><small>{day(row.periodStart)} to {day(row.periodEnd)}</small></span><InteractiveButton aria-label={`Read the report about ${formatScopeLabel(row, districts, schools)}`} onClick={() => void viewReport(row.id)}>Read</InteractiveButton></div></li>)}</ul>}</section>
    {selected && <section className="home-panel" aria-labelledby="read-heading"><h2 id="read-heading">{formatScopeLabel(selected, districts, schools)}</h2><p><span className="staff-tag">Draft: read all of it before you share it</span></p><div className="ministry-draft">{selected.narrativeText}</div>
      {!!selected.changesSummary?.length && <><h3><b>What changed</b></h3><ul className="home-list">{selected.changesSummary.map((row, index) => <li key={index}>{row.metric.replace(/_/g, " ")}: {row.direction} {row.magnitude}</li>)}</ul></>}
      <details><summary>The figures behind it</summary><pre>{JSON.stringify(selected.dataSnapshot, null, 2)}</pre></details><InteractiveButton onClick={() => setSelected(null)}>Close the report</InteractiveButton></section>}
  </div></div>;
}
