"use client";

import { useState } from "react";

/** Files with totals only. */
export default function MoeExportsClient({ districts }: { districts: string[] }) {
  const [district, setDistrict] = useState(districts[0] ?? "");
  return <div className="home"><header className="parent-top"><h1>Downloads</h1><p>Totals to keep or share. An empty cell means the number is not known, or too few pupils stand behind it to show it.</p></header><section className="home-panel" aria-label="Downloads"><ul className="home-list">
    <li><div className="home-row"><span><b>All of Liberia</b><small>One line for each school</small></span><a className="pdv2-action" href="/api/moe/export/national">Download</a></div></li>
    <li><div className="home-row"><span><b>One district</b><small>One line for each school in it</small></span>{districts.length ? <div className="ministry-actions"><label>District<select value={district} onChange={(event) => setDistrict(event.target.value)}>{districts.map((name) => <option key={name}>{name}</option>)}</select></label><a className="pdv2-action" href={`/api/moe/export/district/${encodeURIComponent(district)}`}>Download</a></div> : <span>No district has a school yet.</span>}</div></li>
    <li><div className="home-row"><span><b>Summary to print</b><small>One page for the whole country</small></span><a className="pdv2-action" href="/api/moe/export/summary-pdf">Open</a></div></li></ul></section></div>;
}
