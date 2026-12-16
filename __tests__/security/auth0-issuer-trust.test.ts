/**
 * G4 (CoS, owner two-step directive 2026-12-16). The local browser run points AUTH0_ISSUER at a loopback test IdP.
 * That must never be trustable on a deployment: on Vercel (VERCEL / VERCEL_ENV set) the issuer must be https and not
 * a loopback or local host; locally plain http is accepted for loopback only. An untrusted issuer means "Auth0 not
 * configured", so privileged sign-in fails closed (refused) instead of trusting it; the Management client refuses too.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getAuth0Issuer, isAuth0Configured, isTrustedAuth0Issuer } from "@/lib/auth/privilegedIdentity";

const deployed = { VERCEL: "1", VERCEL_ENV: "production" };
const preview = { VERCEL: "1", VERCEL_ENV: "preview" };
const local = {};

describe("Auth0 issuer trust (G4)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("a real https tenant is trusted everywhere", () => {
    for (const env of [deployed, preview, local]) expect(isTrustedAuth0Issuer("https://liberialearn.us.auth0.com", env)).toBe(true);
  });

  it.each([
    "http://127.0.0.1:3199", "https://127.0.0.1:3199", "http://localhost:3199", "https://localhost", "https://idp.localhost",
    "http://[::1]:3199", "https://[::1]", "https://0.0.0.0", "https://127.8.9.10", "http://liberialearn.us.auth0.com",
  ])("a deployment (production or preview) never trusts %s", (issuer) => {
    expect(isTrustedAuth0Issuer(issuer, deployed)).toBe(false);
    expect(isTrustedAuth0Issuer(issuer, preview)).toBe(false);
  });

  it("VERCEL_ENV alone (without VERCEL) also counts as deployed", () => {
    expect(isTrustedAuth0Issuer("http://127.0.0.1:3199", { VERCEL_ENV: "production" })).toBe(false);
  });

  it("locally, plain http is accepted only for a loopback test IdP", () => {
    expect(isTrustedAuth0Issuer("http://127.0.0.1:3199", local)).toBe(true);
    expect(isTrustedAuth0Issuer("http://localhost:3199", local)).toBe(true);
    expect(isTrustedAuth0Issuer("http://idp.example.org", local)).toBe(false);
  });

  it.each(["", "not a url", "ftp://127.0.0.1", "https://user:pw@tenant.auth0.com", "https://tenant.auth0.com/?x=1", "https://tenant.auth0.com/#f"])(
    "a malformed or unusual issuer is never trusted: %j", (issuer) => {
      expect(isTrustedAuth0Issuer(issuer, local)).toBe(false);
      expect(isTrustedAuth0Issuer(issuer, deployed)).toBe(false);
    });

  it("an untrusted issuer reads as not configured and yields no issuer (fails closed)", () => {
    vi.stubEnv("AUTH0_CLIENT_ID", "id"); vi.stubEnv("AUTH0_CLIENT_SECRET", "secret");
    vi.stubEnv("VERCEL", "1"); vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("AUTH0_ISSUER", "http://127.0.0.1:3199");
    expect(isAuth0Configured()).toBe(false);
    expect(getAuth0Issuer()).toBe("");
    vi.stubEnv("AUTH0_ISSUER", "https://liberialearn.us.auth0.com/");
    expect(isAuth0Configured()).toBe(true);
    expect(getAuth0Issuer()).toBe("https://liberialearn.us.auth0.com");
  });

  it("locally the loopback test IdP is configured (the H phase-2 run)", () => {
    vi.stubEnv("AUTH0_CLIENT_ID", "id"); vi.stubEnv("AUTH0_CLIENT_SECRET", "secret");
    vi.stubEnv("VERCEL", ""); vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("AUTH0_ISSUER", "http://127.0.0.1:3199");
    expect(isAuth0Configured()).toBe(true);
    expect(getAuth0Issuer()).toBe("http://127.0.0.1:3199");
  });
});
