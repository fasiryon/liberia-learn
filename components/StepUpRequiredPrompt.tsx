"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * Fetch callers of a step-up-gated endpoint get 428 PRIVILEGED_STEP_UP_REQUIRED with a stepUpUrl (document navigations get
 * a 303 from the middleware instead). This watches same-origin fetch responses once, app-wide, and offers the re-verify
 * link. It never replays the refused request: after re-verifying, the user returns to this page and repeats the action.
 * The caller's own error handling still runs; this only adds the way forward.
 */
export const STEP_UP_EVENT = "ll:privileged-step-up-required";
const INSTALLED = Symbol.for("ll.stepUpFetchWatch");

/** Only the app's own step-up page, optionally with an encoded callback; anything else is ignored. */
export function stepUpUrlFrom(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const { code, stepUpUrl } = body as { code?: unknown; stepUpUrl?: unknown };
  if (code !== "PRIVILEGED_STEP_UP_REQUIRED" || typeof stepUpUrl !== "string") return null;
  return /^\/auth\/step-up(\?callbackUrl=[^&#]+)?$/.test(stepUpUrl) ? stepUpUrl : null;
}

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

/** The latest offer, kept so a 428 that arrives before the prompt mounts (a page-load fetch) is not lost. */
let pending: string | null = null;
export function takePendingStepUp(): string | null { const url = pending; pending = null; return url; }

/** Wraps fetch once. Exported for tests; the component installs it on window. */
export function installStepUpFetchWatch(target: { fetch: typeof fetch; location: { origin: string }; dispatchEvent(e: Event): boolean }) {
  const marked = target as unknown as Record<symbol, boolean>;
  if (marked[INSTALLED]) return;
  marked[INSTALLED] = true;
  const original = target.fetch.bind(target);
  target.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await original(input, init);
    if (response.status === 428) {
      try {
        if (new URL(requestUrl(input), target.location.origin).origin === target.location.origin) {
          const url = stepUpUrlFrom(await response.clone().json());
          if (url) { pending = url; target.dispatchEvent(new CustomEvent(STEP_UP_EVENT, { detail: { stepUpUrl: url } })); }
        }
      } catch { /* not JSON or not ours: leave it to the caller */ }
    }
    return response;
  }) as typeof fetch;
}

// Installed when this client module loads, i.e. before any page component's effects run, so gated fetches made on page
// load (e.g. GET /api/moe/override on /moe/policies) are watched too (CoS interim REVISE 5cd2d818).
if (typeof window !== "undefined") installStepUpFetchWatch(window);

export function StepUpRequiredPrompt() {
  const [stepUpUrl, setStepUpUrl] = useState<string | null>(null);
  const pathname = usePathname();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    installStepUpFetchWatch(window);
    const onRequired = (e: Event) => { takePendingStepUp(); setStepUpUrl((e as CustomEvent<{ stepUpUrl: string }>).detail.stepUpUrl); };
    window.addEventListener(STEP_UP_EVENT, onRequired);
    const early = takePendingStepUp();
    if (early) setStepUpUrl(early);
    return () => window.removeEventListener(STEP_UP_EVENT, onRequired);
  }, []);
  // A prompt belongs to the page whose request was refused: a route change clears it.
  const shownOn = useRef(pathname);
  useEffect(() => { if (shownOn.current !== pathname) { shownOn.current = pathname; setStepUpUrl(null); } }, [pathname]);
  useEffect(() => { if (stepUpUrl) dialog.current?.focus(); }, [stepUpUrl]);
  if (!stepUpUrl) return null;
  return (
    <div ref={dialog} tabIndex={-1} role="alertdialog" aria-modal="false" aria-labelledby="ll-step-up-title" aria-describedby="ll-step-up-text" data-step-up-required=""
      className="fixed bottom-4 right-4 z-50 max-w-sm rounded border border-[var(--ll-border,#ccc)] bg-[var(--ll-surface,#fff)] p-4 shadow-lg">
      <h2 id="ll-step-up-title" className="font-semibold">Verify it&apos;s you to continue</h2>
      <p id="ll-step-up-text" className="mt-1 text-sm">This action needs a fresh second-factor check. Nothing was changed. Verifying opens another page, so anything you have typed here and not saved will be lost: copy it first if you need it. Afterwards you&apos;ll come back here and can do the action again.</p>
      <div className="mt-3 flex gap-2">
        <a href={stepUpUrl} data-step-up-link="" className="rounded bg-[var(--ll-blue,#1d4ed8)] px-3 py-1 text-white">Verify now</a>
        <button type="button" onClick={() => setStepUpUrl(null)} className="rounded border px-3 py-1">Not now</button>
      </div>
    </div>
  );
}
