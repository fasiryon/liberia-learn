"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** A small menu that opens over the page. It closes on a tap outside it and on Escape. */
export function MenuDetails({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: Event) => { const menu = ref.current; if (menu?.open && !menu.contains(event.target as Node)) menu.open = false; };
    const escape = (event: KeyboardEvent) => {
      const menu = ref.current;
      if (event.key !== "Escape" || !menu?.open) return;
      menu.open = false; menu.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, []);
  return <details ref={ref} className={className}>{children}</details>;
}
