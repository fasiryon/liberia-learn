"use client";

import { useState } from "react";
import Link from "next/link";
import { count, type Taught, readableTaught } from "@/components/ministry/figures";
import { useAnswer } from "@/components/ministry/useAnswer";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Warnings = { byDistrict: { districtId: string; riskFlags: Record<string, number>; latestAt: string | null }[] };

/** Counts of warnings, not of pupils: one pupil can have more than one. */
export default function MoeAlertsPage() {
  const { data, again } = useAnswer<Warnings>("/api/moe/intervention-impact", (body) => Array.isArray(body.byDistrict));
  const { data: districts } = useAnswer<Taught>("/api/moe/delivery-compliance", readableTaught);
  const [only, setOnly] = useState("");
  const named = (id: string) => (id === "unassigned" ? "No district" : districts?.byDistrict.find((row) => row.districtId === id)?.districtName ?? "District not known");
  const all = (data?.byDistrict ?? []).flatMap((row) => Object.entries(row.riskFlags ?? {}).map(([flag, number]) => ({ id: row.districtId, flag, number, latest: row.latestAt })));
  const rows = all.filter((row) => !only || row.id === only), places = Array.from(new Set(all.map((row) => row.id)));
  return <div className="home" aria-busy={data === undefined}><header className="parent-top"><h1>Alerts</h1><p>Warnings about learning, counted by district. No pupil is named.</p></header>
    <section className="home-panel" aria-label="Alerts">{data === undefined ? <p role="status">Loading the alerts…</p> : data === null ? <><p role="alert">The alerts could not load.</p><InteractiveButton onClick={again}>Try again</InteractiveButton></> : !all.length ? <p>No warning has been recorded.</p> : <>
      <div className="ministry-actions"><label>District<select value={only} onChange={(event) => setOnly(event.target.value)}><option value="">All districts</option>{places.map((id) => <option key={id} value={id}>{named(id)}</option>)}</select></label></div>
      <p className="parent-big">{count(rows.reduce((sum, row) => sum + row.number, 0), "warning")}</p>
      <div className="ministry-table"><table><thead><tr><th scope="col">District</th><th scope="col">Kind of warning</th><th scope="col">Warnings</th><th scope="col">Newest in the district</th></tr></thead><tbody>{rows.map((row) => <tr key={`${row.id}:${row.flag}`}><th scope="row">{row.id === "unassigned" ? named(row.id) : <Link href={`/moe/districts/${encodeURIComponent(row.id)}`}>{named(row.id)}</Link>}</th><td>{row.flag.replace(/_/g, " ").toLowerCase()}</td><td>{row.number}</td><td>{row.latest ? new Date(row.latest).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "Not known"}</td></tr>)}</tbody></table></div></>}</section></div>;
}
