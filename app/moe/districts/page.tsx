"use client";

import Link from "next/link";
import { count, plain, readableTaught, standing, STANDING_WORDS, type Taught } from "@/components/ministry/figures";
import { useAnswer } from "@/components/ministry/useAnswer";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Warnings = { byDistrict: { districtId: string; interventionCount: number }[] };

export default function MoeDistrictsPage() {
  const { data, again } = useAnswer<Taught>("/api/moe/delivery-compliance", readableTaught);
  const { data: warnings } = useAnswer<Warnings>("/api/moe/intervention-impact", (body) => Array.isArray(body.byDistrict));
  const rows = [...(data?.byDistrict ?? [])].sort((a, b) => a.districtName.localeCompare(b.districtName));
  const warned = (id: string) => (warnings === undefined ? "…" : warnings === null ? "Not known" : plain(warnings.byDistrict.find((row) => row.districtId === id)?.interventionCount ?? 0));
  return <div className="home" aria-busy={data === undefined}><header className="parent-top"><h1>Districts</h1><p>Every district, its schools, and the lessons taught of those due so far.</p></header>
    <section className="home-panel" aria-label="Districts">{data === undefined ? <p role="status">Loading the districts…</p> : data === null ? <><p role="alert">The districts could not load.</p><InteractiveButton onClick={again}>Try again</InteractiveButton></> : !rows.length ? <p>No district is set up yet.</p> :
      <div className="ministry-table"><table><caption>{count(rows.length, "district")}</caption><thead><tr><th scope="col">District</th><th scope="col">Schools</th><th scope="col">Pupils</th><th scope="col">Lessons taught</th><th scope="col">Learning warnings</th><th scope="col">How it stands</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.districtId}><th scope="row"><Link href={`/moe/districts/${encodeURIComponent(row.districtId)}`}>{row.districtName}</Link></th><td>{plain(row.schoolCount)}</td><td>{plain(row.studentCount)}</td><td>{row.scheduledWorkTotal ? `${plain(row.scheduledWorkDelivered)} of ${plain(row.scheduledWorkTotal)}` : "None planned"}</td><td>{warned(row.districtId)}</td><td>{row.schoolCount ? STANDING_WORDS[standing(row)] : "No school yet"}</td></tr>)}</tbody></table></div>}</section></div>;
}
