"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import map from "./liberiaVisionMap.data.json";
import "./LiberiaVisionMap.css";

const JOURNEY = ["Primary", "Junior High", "Senior High", "WAEC", "Graduation"];
const [left, top, width, height] = map.viewBox, [x, y] = map.start;
/** Seconds after the start. The light needs 0.3 s to cross a border, and the whole story rests at 5.0 s: longer motion would need a pause button (WCAG 2.2.2). */
const after = (seconds: number) => ({ "--at": `${seconds.toFixed(2)}s` }) as CSSProperties;

const lit = (step: number, i: number) => 0.9 + step * 0.32 + (i % 3) * 0.06;

/**
 * Where the country is going, not where the platform is used: the light crosses only real county borders and carries no numbers.
 * The plain styles are the finished picture. The motion only leads up to it, so it also stands alone without motion or script.
 */
export function LiberiaVisionMap() {
  const light = useId(), box = useRef<HTMLElement>(null);
  const [waiting, setWaiting] = useState(false);
  // On a phone the map can start below the screen. Then the story waits until it is seen.
  useEffect(() => {
    if (!box.current || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((entries) => {
      // A slow phone can deliver several moments at once. Seen in any of them is seen.
      const seen = entries.some((entry) => entry.isIntersecting);
      setWaiting(!seen);
      if (seen) watch.disconnect();
    }, { threshold: 0.3 });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  return <figure className="vm" ref={box} data-waiting={waiting || undefined}>
    <svg className="vm-map" viewBox={`${left} ${top} ${width} ${height}`} role="img" aria-label="Map of Liberia with the borders of its 15 counties">
      <defs><radialGradient id={light} gradientUnits="userSpaceOnUse" cx={x} cy={y} r={width * 0.9}>
        <stop offset="0" stopColor="#dcebaa" /><stop offset=".28" stopColor="#93c982" /><stop offset="1" stopColor="#4f9a58" />
      </radialGradient></defs>
      <g className="vm-counties" fill={`url(#${light})`}>
        {map.counties.map((county, i) => <path key={county.id} id={`${light}${county.id}`} data-county={county.id} d={county.path} style={after(lit(county.step, i))} />)}
      </g>
      {/* The energy that travels: each county glows for a moment and hands the light on. At rest nothing of it is left. */}
      <g className="vm-energy">{map.counties.map((county, i) => <use key={county.id} href={`#${light}${county.id}`} style={after(lit(county.step, i))} />)}</g>
      {/* Above the light, so every border stays sharp at every moment. */}
      <g className="vm-borders">{map.counties.map((county, i) => <use key={county.id} href={`#${light}${county.id}`} style={after(lit(county.step, i))} />)}</g>
      <g className="vm-point"><circle className="vm-halo" cx={x} cy={y} r="24" /><circle className="vm-dot" cx={x} cy={y} r="8.5" /></g>
    </svg>
    <ol className="vm-journey" aria-label="A student's journey">
      {JOURNEY.map((stage, i) => <li key={stage} style={after(3.05 + i * 0.2)}><span>{stage}</span></li>)}
    </ol>
    <figcaption>
      <p className="vm-line"><span>Every county.</span> <span>Every classroom.</span> <span>One standard.</span></p>
      <p className="vm-note">Our vision for Liberia.</p>
      <a className="vm-source" href="https://creativecommons.org/licenses/by/3.0/igo/">Borders, simplified: UNMIL / OCHA ROWCA via geoBoundaries, CC BY 3.0 IGO</a>
    </figcaption>
  </figure>;
}
