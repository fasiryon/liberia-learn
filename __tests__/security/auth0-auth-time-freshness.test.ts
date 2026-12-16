/**
 * G3 (CoS, owner two-step directive 2026-12-16). Both Auth0 providers request a fresh authentication
 * (prompt=login, max_age=0). OIDC Core 3.1.2.1: when max_age is requested the client must check auth_time.
 * Assurance needs amr "mfa" AND an auth_time that is present, recent and not in the future. A missing auth_time is
 * never "authenticated just now" (auth0Claims.ts falls back to new Date(); it is SEC-21 byte-bound, so the check
 * lives in auth0Freshness.ts and is enforced in the signIn callback).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AUTH0_AUTH_TIME_FUTURE_SKEW_SECONDS, AUTH0_AUTH_TIME_MAX_AGE_SECONDS, auth0AuthTimeAssurance } from "@/lib/auth/auth0Freshness";

function idToken(payload: Record<string, unknown>) {
  const encode = (value: Record<string, unknown>) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none", typ: "JWT" })}.${encode(payload)}.`;
}
const NOW = 1_800_000_000_000;
const base = { sub: "auth0|admin-1", amr: ["pwd", "mfa"], email_verified: true };
const at = (authTime: unknown) => auth0AuthTimeAssurance(idToken({ ...base, auth_time: authTime }), NOW);

describe("Auth0 auth_time freshness (G3)", () => {
  it("a fresh auth_time is assurance, dated at auth_time (not at the callback)", () => {
    expect(at(NOW / 1000 - 20)).toEqual({ fresh: true, authenticatedAt: new Date(NOW - 20_000) });
  });

  it("a MISSING auth_time is not assurance", () => {
    expect(auth0AuthTimeAssurance(idToken({ ...base }), NOW)).toEqual({ fresh: false, reason: "missing" });
  });

  it.each([["a string", "1800000000"], ["null (JSON NaN)", Number.NaN], ["an object", { t: 1 }]])("a non-numeric auth_time (%s) is not assurance", (_n, value) => {
    expect(at(value)).toEqual({ fresh: false, reason: "missing" });
  });

  it("a STALE auth_time (an old IdP session reused despite max_age=0) is not assurance; the edge is inclusive", () => {
    expect(at(NOW / 1000 - AUTH0_AUTH_TIME_MAX_AGE_SECONDS - 1)).toEqual({ fresh: false, reason: "stale" });
    expect(at(NOW / 1000 - AUTH0_AUTH_TIME_MAX_AGE_SECONDS).fresh).toBe(true);
  });

  it("an auth_time beyond the future clock-skew allowance is not assurance; within skew is", () => {
    expect(at(NOW / 1000 + AUTH0_AUTH_TIME_FUTURE_SKEW_SECONDS + 1)).toEqual({ fresh: false, reason: "future" });
    expect(at(NOW / 1000 + AUTH0_AUTH_TIME_FUTURE_SKEW_SECONDS).fresh).toBe(true);
  });

  it("an absent or undecodable token is not assurance", () => {
    expect(auth0AuthTimeAssurance(undefined, NOW)).toEqual({ fresh: false, reason: "unreadable" });
    expect(auth0AuthTimeAssurance("not-a-jwt", NOW)).toEqual({ fresh: false, reason: "unreadable" });
  });

  it("the window is short: the request asks for max_age=0, so minutes, not hours", () => {
    expect(AUTH0_AUTH_TIME_MAX_AGE_SECONDS).toBeGreaterThan(0);
    expect(AUTH0_AUTH_TIME_MAX_AGE_SECONDS).toBeLessThanOrEqual(600);
    expect(AUTH0_AUTH_TIME_FUTURE_SKEW_SECONDS).toBeLessThanOrEqual(120);
  });

  it("WIRING: the Auth0 signIn branch refuses before any account read unless auth_time is fresh, and records the IdP auth_time", () => {
    const src = readFileSync("lib/auth.ts", "utf8");
    const branch = src.slice(src.indexOf('account?.provider === "auth0" || account?.provider === "auth0-step-up"'));
    const check = branch.indexOf("auth0AuthTimeAssurance(account.id_token)");
    const refuse = branch.indexOf('if (!authTimeAssurance.fresh) return "/login?error=MfaRequired"');
    const read = branch.indexOf("prisma.user.findUnique");
    expect(check).toBeGreaterThan(0);
    expect(refuse).toBeGreaterThan(check);
    expect(read).toBeGreaterThan(refuse);
    expect(branch).toContain("authenticatedAt: authTimeAssurance.authenticatedAt.getTime()");
    expect(branch).not.toContain("authenticatedAt: assurance.authenticatedAt.getTime()");
  });
});
