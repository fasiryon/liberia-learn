"use client";

import Link from "next/link";
import { percent, plain, readableTaught, standing, STANDING_WORDS, taughtCsv, type Taught } from "@/components/ministry/figures";
import { useAnswer } from "@/components/ministry/useAnswer";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

function save(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8;" })), link = document.createElement("a");
  link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove(); URL.revokeObjectURL(url);
}

/** Lessons taught out of the lessons that were due. The address says "compliance"; the page says what it means. */
export default function MoeCompliancePage() {
  const { data, again } = useAnswer<Taught>("/api/moe/delivery-compliance", readableTaught);
  const national = data?.national, planned = data?.byDistrict.filter((row) => row.scheduledWorkTotal > 0) ?? [];
  const facts = national ? [["Taught as planned", percent(national.compliancePct, "Nothing planned yet")], ["Lessons taught", national.scheduledWorkTotal ? `${plain(national.scheduledWorkDelivered)} of ${plain(national.scheduledWorkTotal)}` : "None planned yet"], ["Due but not taught", national.scheduledWorkTotal ? plain(national.scheduledWorkTotal - national.scheduledWorkDelivered) : "None planned yet"], ["Districts with every lesson taught", planned.length ? `${planned.filter((row) => row.compliancePct! >= 100).length} of ${planned.length}` : "None planned yet"]] : [];
  return <div className="home" aria-busy={data === undefined}><header className="parent-top"><h1>Lessons taught as planned</h1><p>A lesson counts once its day has passed or its teacher has marked it as taught.</p></header>
    {data === undefined ? <p role="status">Loading the lessons…</p> : data === null ? <section className="home-panel"><p role="alert">The lessons could not load. Nothing here is shown as zero.</p><InteractiveButton onClick={again}>Try again</InteractiveButton></section> : <div className="parent-stack">
      <section className="admin-facts" aria-label="All of Liberia"><ul className="staff-facts">{facts.map(([words, value]) => <li key={words}><div className="ministry-fact"><span>{words}</span><b data-unknown={!/\d/.test(value) || undefined}>{value}</b></div></li>)}</ul></section>
      <section className="home-panel" aria-labelledby="by-heading"><h2 id="by-heading">By district</h2>{!data.byDistrict.length ? <p>No district is set up yet.</p> : <><div className="ministry-table"><table><thead><tr><th scope="col">District</th><th scope="col">Schools</th><th scope="col">Lessons taught</th><th scope="col">Taught as planned</th><th scope="col">How it stands</th></tr></thead>
        <tbody>{[...data.byDistrict].sort((a, b) => a.districtName.localeCompare(b.districtName)).map((row) => <tr key={row.districtId}><th scope="row"><Link href={`/moe/districts/${encodeURIComponent(row.districtId)}`}>{row.districtName}</Link></th><td>{plain(row.schoolCount)}</td><td>{row.scheduledWorkTotal ? `${plain(row.scheduledWorkDelivered)} of ${plain(row.scheduledWorkTotal)}` : "None planned"}</td><td>{percent(row.compliancePct)}</td><td>{row.schoolCount ? STANDING_WORDS[standing(row)] : "No school yet"}</td></tr>)}</tbody></table></div>
        <InteractiveButton onClick={() => save(taughtCsv(data.byDistrict), `lessons-taught-${new Date().toISOString().slice(0, 10)}.csv`)}>Download this table</InteractiveButton></>}</section></div>}</div>;
}
