"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { MAP_CREDIT } from "@/lib/legal/credits";

/** A native disclosure, so the credit that the licence asks for also opens by keyboard and before any script has loaded. */
export function MapCredit() {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const details = box.current;
      if (!details?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        // The reader goes back to the button only when they were in the credit.
        if (details.contains(document.activeElement)) details.querySelector("summary")?.focus();
      } else if (details.contains(event.target as Node)) return;
      details.open = false;
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => { document.removeEventListener("keydown", close); document.removeEventListener("pointerdown", close); };
  }, []);
  return <details className="vm-credit" ref={box}>
    <summary aria-label="Map source and license" title="Map source and license">
      <svg className="vm-info" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="12" cy="7.75" r="1.15" fill="currentColor" /><path d="M12 11v5.75" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" /></svg>
      <svg className="vm-close" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11m0-11l-11 11" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" /></svg>
    </summary>
    <div className="vm-credit-text">
      <p><b>{MAP_CREDIT.title}</b></p>
      <p>{MAP_CREDIT.makers}.</p>
      <p>{MAP_CREDIT.changes}</p>
      <ul>
        {MAP_CREDIT.sources.map((source) => <li key={source.href}><a href={source.href}>{source.label}</a></li>)}
        <li><a href={MAP_CREDIT.licence.href} rel="license">{MAP_CREDIT.licence.name}</a></li>
        <li><Link href="/legal/credits">All credits and licenses</Link></li>
      </ul>
    </div>
  </details>;
}
