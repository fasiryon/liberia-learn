/**
 * G4 (CoS, owner two-step directive 2026-12-16; Atlas REVISE 2026-12-17). The local browser run points AUTH0_ISSUER
 * at a loopback test IdP. A loopback issuer is trusted ONLY in a positive, isolated synthetic test context
 * (E2E_SYNTHETIC=1 and CI=true and neither VERCEL nor VERCEL_ENV set) and then only as plain http or https to a
 * loopback host. Every other context (Vercel Production/Preview, a standalone production server that sets no Vercel
 * variables, an ordinary local run) requires an https, non-loopback issuer. An untrusted issuer means "Auth0 not
 * configured", so privileged sign-in fails closed instead of trusting it; the Management client refuses too.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { getAuth0Issuer, isAuth0Configured, isTrustedAuth0Issuer } from "@/lib/auth/privilegedIdentity";

const vercelProduction = { VERCEL: "1", VERCEL_ENV: "production" };
const vercelPreview = { VERCEL: "1", VERCEL_ENV: "preview" };
const standaloneProduction = { NODE_ENV: "production" };
const plainLocal = {};
const syntheticTest = { E2E_SYNTHETIC: "1", CI: "true" };
const nonTestContexts = { vercelProduction, vercelPreview, standaloneProduction, plainLocal };

const TENANT = "https://liberialearn.us.auth0.com";
// Canonical and non-canonical spellings of loopback / local hosts (WHATWG URL normalises several of them).
const LOOPBACK_ISSUERS = [
  "http://127.0.0.1:3199", "https://127.0.0.1:3199", "https://127.8.9.10", "https://127.1", "https://2130706433",
  "https://0x7f.0.0.1", "http://localhost:3199", "https://localhost", "https://LOCALHOST", "https://localhost.",
  "https://idp.localhost", "http://[::1]:3199", "https://[::1]", "https://[0:0:0:0:0:0:0:1]", "https://[::]",
  "https://[::ffff:127.0.0.1]", "https://0.0.0.0",
];

describe("Auth0 issuer trust (G4)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("a real https tenant is trusted in every context", () => {
    for (const env of [...Object.values(nonTestContexts), syntheticTest]) expect(isTrustedAuth0Issuer(TENANT, env)).toBe(true);
  });

  describe.each(Object.entries(nonTestContexts))("outside a synthetic test context (%s)", (_name, env) => {
    it.each(LOOPBACK_ISSUERS)("never trusts the loopback issuer %s", (issuer) => {
      expect(isTrustedAuth0Issuer(issuer, env)).toBe(false);
    });
    it("never trusts plain http to a real host", () => {
      expect(isTrustedAuth0Issuer("http://liberialearn.us.auth0.com", env)).toBe(false);
    });
  });

  it("a standalone production server with no Vercel variables gets the deployed rule, not the local one", () => {
    expect(isTrustedAuth0Issuer("http://127.0.0.1:3199", standaloneProduction)).toBe(false);
    expect(isTrustedAuth0Issuer(TENANT, standaloneProduction)).toBe(true);
  });

  it("the synthetic test context trusts a loopback test IdP (the H phase-2 run)", () => {
    for (const issuer of ["http://127.0.0.1:3199", "http://localhost:3199", "http://[::1]:3199", "https://127.0.0.1:3199"])
      expect(isTrustedAuth0Issuer(issuer, syntheticTest)).toBe(true);
  });

  it("the synthetic test context still refuses plain http to a non-loopback host", () => {
    expect(isTrustedAuth0Issuer("http://idp.example.org", syntheticTest)).toBe(false);
  });

  it.each([
    ["only E2E_SYNTHETIC", { E2E_SYNTHETIC: "1" }],
    ["only CI", { CI: "true" }],
    ["E2E_SYNTHETIC not exactly 1", { E2E_SYNTHETIC: "true", CI: "true" }],
    ["CI not exactly true", { E2E_SYNTHETIC: "1", CI: "1" }],
    ["synthetic flags on Vercel Production", { ...syntheticTest, ...vercelProduction }],
    ["synthetic flags on Vercel Preview", { ...syntheticTest, ...vercelPreview }],
    ["synthetic flags with VERCEL_ENV only", { ...syntheticTest, VERCEL_ENV: "production" }],
    ["synthetic flags with VERCEL only", { ...syntheticTest, VERCEL: "1" }],
  ])("an incomplete or deployed test context (%s) never trusts a loopback issuer", (_name, env) => {
    expect(isTrustedAuth0Issuer("http://127.0.0.1:3199", env)).toBe(false);
    expect(isTrustedAuth0Issuer("https://127.0.0.1:3199", env)).toBe(false);
  });

  it.each(["", "not a url", "ftp://127.0.0.1", "https://user:pw@tenant.auth0.com", "https://tenant.auth0.com/?x=1", "https://tenant.auth0.com/#f"])(
    "a malformed or unusual issuer is never trusted: %j", (issuer) => {
      for (const env of [...Object.values(nonTestContexts), syntheticTest]) expect(isTrustedAuth0Issuer(issuer, env)).toBe(false);
    });

  it("an untrusted issuer reads as not configured and yields no issuer (fails closed)", () => {
    vi.stubEnv("AUTH0_CLIENT_ID", "id"); vi.stubEnv("AUTH0_CLIENT_SECRET", "secret");
    vi.stubEnv("VERCEL", "1"); vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("AUTH0_ISSUER", "http://127.0.0.1:3199");
    expect(isAuth0Configured()).toBe(false);
    expect(getAuth0Issuer()).toBe("");
    vi.stubEnv("AUTH0_ISSUER", `${TENANT}/`);
    expect(isAuth0Configured()).toBe(true);
    expect(getAuth0Issuer()).toBe(TENANT);
  });

  it("a standalone production process (no Vercel, no synthetic flags) refuses the loopback IdP from process.env", () => {
    vi.stubEnv("AUTH0_CLIENT_ID", "id"); vi.stubEnv("AUTH0_CLIENT_SECRET", "secret");
    vi.stubEnv("VERCEL", ""); vi.stubEnv("VERCEL_ENV", ""); vi.stubEnv("E2E_SYNTHETIC", ""); vi.stubEnv("CI", "");
    vi.stubEnv("AUTH0_ISSUER", "http://127.0.0.1:3199");
    expect(isAuth0Configured()).toBe(false);
    expect(getAuth0Issuer()).toBe("");
  });

  it("the synthetic local run configures the loopback test IdP from process.env (positive local H)", () => {
    vi.stubEnv("AUTH0_CLIENT_ID", "id"); vi.stubEnv("AUTH0_CLIENT_SECRET", "secret");
    vi.stubEnv("VERCEL", ""); vi.stubEnv("VERCEL_ENV", ""); vi.stubEnv("E2E_SYNTHETIC", "1"); vi.stubEnv("CI", "true");
    vi.stubEnv("AUTH0_ISSUER", "http://127.0.0.1:3199");
    expect(isAuth0Configured()).toBe(true);
    expect(getAuth0Issuer()).toBe("http://127.0.0.1:3199");
  });
});
