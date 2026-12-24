import { decodeJwt } from "jose";

/**
 * G3 (CoS, owner two-step directive 2026-12-16). Both Auth0 providers request a fresh authentication
 * (prompt=login, max_age=0). OIDC Core 3.1.2.1: when max_age is requested the client checks auth_time.
 *
 * Kept separate from auth0Claims.ts on purpose: that parser is byte-bound by SEC-21, and its `new Date()`
 * fallback for a missing auth_time must not be trusted. This check reads auth_time from the ID token itself and
 * is required, in addition to amr "mfa", before an Auth0 sign-in or step-up grants privileged assurance.
 * The window covers the user's time on the IdP page plus clock skew: minutes, never hours.
 */
export const AUTH0_AUTH_TIME_MAX_AGE_SECONDS = 300;
export const AUTH0_AUTH_TIME_FUTURE_SKEW_SECONDS = 60;

export type Auth0AuthTime = { fresh: true; authenticatedAt: Date } | { fresh: false; reason: "missing" | "stale" | "future" | "unreadable" };

export function auth0AuthTimeAssurance(idToken: string | null | undefined, nowMs = Date.now()): Auth0AuthTime {
  if (!idToken) return { fresh: false, reason: "unreadable" };
  let authTime: unknown;
  try { authTime = decodeJwt(idToken).auth_time; } catch { return { fresh: false, reason: "unreadable" }; }
  if (typeof authTime !== "number" || !Number.isFinite(authTime)) return { fresh: false, reason: "missing" };
  const authMs = authTime * 1000;
  if (nowMs - authMs > AUTH0_AUTH_TIME_MAX_AGE_SECONDS * 1000) return { fresh: false, reason: "stale" };
  if (authMs - nowMs > AUTH0_AUTH_TIME_FUTURE_SKEW_SECONDS * 1000) return { fresh: false, reason: "future" };
  return { fresh: true, authenticatedAt: new Date(authMs) };
}
