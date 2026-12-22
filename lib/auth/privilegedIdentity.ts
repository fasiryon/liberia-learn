export const AUTH0_MFA_ACR =
  "http://schemas.openid.net/pape/policies/2007/06/multi-factor";

export const PRIVILEGED_ROLES = new Set([
  "ADMIN",
  "DISTRICT_ADMIN",
  "MOE_OFFICIAL",
  "MOE_SUPER_ADMIN",
  "MOE_DISTRICT_ADMIN",
]);

export type PrivilegedAssurance = {
  authProvider?: string | null;
  mfaVerifiedAt?: number | null;
  assuranceExpiresAt?: number | null;
  securityVersion?: number | null;
  privilegedSessionId?: string | null;
};

export type PrivilegedUserLike = PrivilegedAssurance & {
  role?: string | null;
  isPlatformAdmin?: boolean;
};

export function isPrivilegedAccount(user: PrivilegedUserLike): boolean {
  return user.isPlatformAdmin === true || PRIVILEGED_ROLES.has(user.role ?? "");
}

export function isPrivilegedMfaEnforced(): boolean {
  return process.env.PRIVILEGED_MFA_ENFORCEMENT_ENABLED?.trim().toLowerCase() === "true";
}

type IssuerEnv = { VERCEL?: string; VERCEL_ENV?: string; E2E_SYNTHETIC?: string; CI?: string; NODE_ENV?: string };

/** Hostnames are already WHATWG-normalised (lower case, IPv4 shorthand/hex/decimal expanded, IPv6 compressed). */
const isLoopbackHost = (rawHost: string) => {
  const host = rawHost.replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0" || /^127(?:\.\d{1,3}){3}$/.test(host) ||
    host === "[::1]" || host === "[::]" || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host);
};

/**
 * Positive, isolated synthetic test context: the same convention as lib/rateLimit.ts and
 * scripts/e2e/school-day-contract.ts. Exact values only; any Vercel marker disqualifies it.
 */
const isSyntheticTestContext = (env: IssuerEnv) =>
  env.E2E_SYNTHETIC === "1" && env.CI === "true" && !env.VERCEL?.trim() && !env.VERCEL_ENV?.trim();

/**
 * G4 (CoS, owner two-step directive 2026-12-16). The local browser run points AUTH0_ISSUER at a loopback test IdP;
 * that must never be trustable outside that run (Atlas REVISE 12-17). A loopback issuer (http or https) is trusted only in
 * the positive synthetic test context (E2E_SYNTHETIC=1, CI=true, no Vercel marker); everywhere else, including a
 * standalone production server, only an https, non-loopback issuer is trusted. No credentials, query or fragment.
 * An untrusted issuer reads as "not configured", so privileged sign-in fails closed.
 */
export function isTrustedAuth0Issuer(raw: string, env: IssuerEnv = process.env): boolean {
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return false; }
  if (url.username || url.password || url.search || url.hash) return false;
  const loopback = isLoopbackHost(url.hostname.toLowerCase());
  // Atlas 12-17: loopback is a positive opt-in for the isolated synthetic test run only. Every other context,
  // including a standalone production server that sets no Vercel variables, requires https to a non-loopback host.
  if (isSyntheticTestContext(env) && loopback) return url.protocol === "http:" || url.protocol === "https:";
  return url.protocol === "https:" && !loopback;
}

export function getAuth0Issuer(): string {
  const issuer = (process.env.AUTH0_ISSUER?.trim() ?? "").replace(/\/$/, "");
  return issuer && isTrustedAuth0Issuer(issuer) ? issuer : "";
}

export function isAuth0Configured(): boolean {
  return Boolean(
    process.env.AUTH0_CLIENT_ID?.trim() &&
      process.env.AUTH0_CLIENT_SECRET?.trim() &&
      getAuth0Issuer()
  );
}

export function getStepUpMaxAgeSeconds(): number {
  const configured = Number.parseInt(process.env.PRIVILEGED_STEP_UP_MAX_AGE_SECONDS ?? "600", 10);
  if (!Number.isFinite(configured)) return 600;
  return Math.min(1800, Math.max(60, configured));
}

/**
 * G3 step-up clock (Atlas REVISE 12-17): the step-up timestamp is the EARLIER of the verified IdP authentication time
 * and the callback receipt time, so a token that was already minutes old cannot extend the step-up window, and one
 * dated slightly in the future (allowed skew) is bounded by receipt. An unusable time falls back to receipt.
 */
export function privilegedStepUpVerifiedAt(authenticatedAtMs: number, receivedAtMs: number): number {
  if (!Number.isFinite(authenticatedAtMs) || authenticatedAtMs < 0) return receivedAtMs;
  return Math.min(authenticatedAtMs, receivedAtMs);
}

export function hasRecentPrivilegedStepUp(
  user: PrivilegedUserLike,
  nowMs = Date.now()
): boolean {
  if (!isPrivilegedAccount(user)) return false;
  if (user.authProvider !== "auth0" && user.authProvider !== "break-glass") return false;
  if (!user.mfaVerifiedAt || !user.assuranceExpiresAt) return false;

  const maxAgeMs = getStepUpMaxAgeSeconds() * 1000;
  return (
    user.mfaVerifiedAt <= nowMs &&
    nowMs - user.mfaVerifiedAt <= maxAgeMs &&
    user.assuranceExpiresAt > nowMs
  );
}

export function assertRecentPrivilegedStepUp(user: PrivilegedUserLike): void {
  if (!isPrivilegedMfaEnforced()) return;
  if (hasRecentPrivilegedStepUp(user)) return;

  throw Object.assign(new Error("Step-up authentication required"), {
    status: 428,
    code: "PRIVILEGED_STEP_UP_REQUIRED",
    stepUpUrl: "/auth/step-up",
  });
}

export function isSensitivePrivilegedRequest(pathname: string, method: string): boolean {
  const verb = method.toUpperCase();
  const mutating = !["GET", "HEAD", "OPTIONS"].includes(verb);

  if (
    pathname.startsWith("/api/admin/governance/exports/") ||
    pathname.startsWith("/api/admin/interoperability/") && pathname.includes("/export") ||
    pathname === "/api/admin/training/export" ||
    pathname.startsWith("/api/moe/export/")
  ) {
    return true;
  }

  if (
    pathname === "/api/admin/curriculum/approve" ||
    pathname === "/api/admin/curriculum/reject" ||
    pathname.startsWith("/api/admin/content-review/") && mutating ||
    pathname === "/api/moe/curriculum/publish" ||
    pathname.startsWith("/api/moe/submissions/") && pathname.endsWith("/review") ||
    pathname === "/api/moe/override"
  ) {
    return true;
  }

  if (!mutating) return false;

  return (
    pathname.startsWith("/api/platform/security/") ||
    pathname.startsWith("/api/platform/") ||
    pathname.startsWith("/api/admin/ops/") ||
    pathname === "/api/admin/curriculum/national-factory" ||
    pathname.startsWith("/api/moe/policies")
  );
}

/** An API endpoint (often POST-only) is never a browser return destination (Atlas 12-21). */
export function isApiPath(path: string): boolean {
  return path === "/api" || path.startsWith("/api/") || path.startsWith("/api?");
}

/**
 * Where the step-up page sends the user afterwards. A page request returns to that page. A refused API call returns to
 * the page that made it, taken from the Referer only when it is on the trusted app origin and is itself a page, never an
 * API path; otherwise no callback at all, so the step-up page uses its role-hub default. The sensitive API action is
 * never replayed: the user repeats it explicitly after re-verifying.
 */
export function getStepUpCallbackUrl(
  pathname: string,
  search = "",
  source: { referer?: string | null; appOrigin?: string | null } = {}
): string {
  if (!isApiPath(pathname)) return `/auth/step-up?callbackUrl=${encodeURIComponent(`${pathname}${search}`)}`;
  const page = refererPage(source.referer, source.appOrigin);
  return page ? `/auth/step-up?callbackUrl=${encodeURIComponent(page)}` : "/auth/step-up";
}

function refererPage(referer: string | null | undefined, appOrigin: string | null | undefined): string | null {
  if (!referer || !appOrigin) return null;
  let url: URL;
  try { url = new URL(referer); } catch { return null; }
  if (url.origin !== appOrigin) return null;
  const path = `${url.pathname}${url.search}`;
  if (isApiPath(url.pathname) || url.pathname.startsWith("/auth/step-up") || path.startsWith("//") || /[\u0000-\u001f\u007f\\]/.test(path)) return null;
  return path;
}
