"use client";

import { useParams } from "next/navigation";
import { count, percent, plain, readableTaught, standing, STANDING_WORDS, type Taught } from "@/components/ministry/figures";
import { useAnswer } from "@/components/ministry/useAnswer";
import { InteractiveButton } from "@/components/ui/InteractiveButton";

type Warnings = { byDistrict: { districtId: string; interventionCount: number; riskFlags: Record<string, number> }[] };

export default function MoeDistrictDetailPage() {
  const id = useParams()?.districtId;
  const { data, again } = useAnswer<Taught>("/api/moe/delivery-compliance", readableTaught);
  const { data: warnings } = useAnswer<Warnings>("/api/moe/intervention-impact", (body) => Array.isArray(body.byDistrict));
  const row = data?.byDistrict.find((one) => one.districtId === id), flags = Object.entries(warnings?.byDistrict.find((one) => one.districtId === id)?.riskFlags ?? {});
  return <div className="home" aria-busy={data === undefined}><header className="parent-top"><h1>{row?.districtName ?? "District"}</h1>{row?.region && <p>{row.region}</p>}</header><div className="parent-stack">
    {data === undefined ? <p role="status">Loading the district…</p> : data === null ? <section className="home-panel"><p role="alert">The district could not load.</p><InteractiveButton onClick={again}>Try again</InteractiveButton></section> : !row ? <section className="home-panel"><p>This district could not be found.</p></section> : <>
      <section className="admin-facts" aria-label="This district"><ul className="staff-facts">{[["Schools", plain(row.schoolCount)], ["Pupils", plain(row.studentCount)], ["Lessons taught", row.scheduledWorkTotal ? `${plain(row.scheduledWorkDelivered)} of ${plain(row.scheduledWorkTotal)}` : "None planned yet"], ["Taught as planned", percent(row.compliancePct, "Nothing planned yet")]].map(([words, value]) => <li key={words}><div className="ministry-fact"><span>{words}</span><b data-unknown={!/\d/.test(value) || undefined}>{value}</b></div></li>)}</ul></section>
      {row.schoolCount > 0 && <p><span className="staff-tag">{STANDING_WORDS[standing(row)]}</span></p>}
      <section className="home-panel" aria-labelledby="warn-heading"><h2 id="warn-heading">Learning warnings</h2>{warnings === undefined ? <p role="status">Loading…</p> : warnings === null ? <p>The warnings could not load.</p> : !flags.length ? <p>No warning has been recorded for this district.</p> : <ul className="home-list">{flags.map(([flag, number]) => <li key={flag}><div className="home-row"><span><b>{flag.replace(/_/g, " ").toLowerCase()}</b></span><strong className="home-state">{count(number, "warning")}</strong></div></li>)}</ul>}</section></>}
    <div><InteractiveButton href="/moe/districts">All districts</InteractiveButton></div>
  </div></div>;
}
