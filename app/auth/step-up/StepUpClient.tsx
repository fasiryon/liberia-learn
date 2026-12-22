"use client";

import { signIn } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { isSafeInternalPath } from "@/lib/auth/safeRedirect";

/** A safe callbackUrl wins; otherwise the role hub /app (the 428 response's stepUpUrl carries none, so a platform
 *  admin re-verifying would otherwise land on the school-admin panel). CoS 12-16, same class as managedAdminCallbackUrl. */
export function safeCallbackUrl(value: string | null): string {
  // Never return to an API endpoint after step-up (Atlas 12-21): it is not a page and replays nothing safely.
  if (!isSafeInternalPath(value)) return "/app";
  // Test the RESOLVED path: "/x/../api/y", "/./api/y" and "/%2e/api/y" all resolve to /api/y (CoS interim P3).
  let resolved: string;
  try { resolved = new URL(value, "http://callback.invalid").pathname; } catch { return "/app"; }
  if (resolved === "/api" || resolved.startsWith("/api/")) return "/app";
  return value;
}

export default function StepUpClient({ auth0Configured }: { auth0Configured: boolean }) {
  const searchParams = useSearchParams();
  const callbackUrl = safeCallbackUrl(searchParams.get("callbackUrl"));

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--ll-bg)] px-4 py-8">
      <section className="w-full max-w-md space-y-5 rounded-xl border border-[var(--ll-border)] bg-[var(--ll-surface)] p-7">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-[var(--ll-yellow)]">
            Security check
          </p>
          <h1 className="mt-2 text-xl font-semibold text-[var(--ll-text)]">
            Confirm this sensitive action
          </h1>
          <p className="mt-2 text-sm text-[var(--ll-text-muted)]">
            Re-enter your managed identity credentials and complete MFA. The confirmation is valid for a short period.
          </p>
        </div>
        {auth0Configured ? (
          <button
            type="button"
            onClick={() => signIn("auth0-step-up", { callbackUrl })}
            className="flex min-h-12 w-full items-center justify-center rounded-xl bg-[var(--ll-yellow)] px-4 py-3 font-semibold text-[var(--ll-bg)]"
          >
            Verify with MFA
          </button>
        ) : (
          <p role="alert" className="rounded-lg border border-red-800 bg-red-950/40 px-3 py-3 text-sm text-red-300">
            Managed MFA is not configured. Contact the platform security owner.
          </p>
        )}
      </section>
    </main>
  );
}
