/**
 * Trusted application origin (CoS, Atlas 12-17: "check redirects against a trusted configured origin and do not trust
 * forwarded headers"). H receipt-h-1797528572 showed pre-factor redirects carrying the server's own host
 * (http://localhost:3100) instead of the configured origin (NEXTAUTH_URL http://127.0.0.1:3100); the same mismatch
 * makes the CSRF Origin check refuse a genuine same-origin browser POST. The operator-configured origin is now the
 * redirect base and an accepted CSRF origin; the request's own origin stays accepted, so no deployment gets stricter,
 * and no forwarded header is ever consulted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));

import { getToken } from "next-auth/jwt";
import { getConfiguredAppOrigin, withTrustedOrigin } from "@/lib/security/appOrigin";
import { assertSameOriginJson, CrossOriginRequestError } from "@/lib/security/sameOrigin";
import { middleware } from "../../middleware";

const CONFIGURED = "http://127.0.0.1:3100";

function jsonPost(url: string, headers: Record<string, string>): Request {
  return new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: "{}" });
}
function csrfCode(fn: () => void): string | null {
  try { fn(); return null; } catch (e) { return e instanceof CrossOriginRequestError ? e.code : "OTHER"; }
}

describe("getConfiguredAppOrigin", () => {
  it.each([
    ["http://127.0.0.1:3100", "http://127.0.0.1:3100"],
    ["https://liberia-learn.vercel.app/", "https://liberia-learn.vercel.app"],
    ["https://liberia-learn.vercel.app/api/auth", "https://liberia-learn.vercel.app"],
    ["  https://Example.org  ", "https://example.org"],
  ])("NEXTAUTH_URL %j gives origin %j", (raw, origin) => {
    expect(getConfiguredAppOrigin({ NEXTAUTH_URL: raw })).toBe(origin);
  });

  it.each([undefined, "", "not a url", "ftp://example.org", "https://user:pw@example.org", "javascript:alert(1)"])(
    "an absent or unusable NEXTAUTH_URL (%j) yields null", (raw) => {
      expect(getConfiguredAppOrigin({ NEXTAUTH_URL: raw })).toBeNull();
    });
});

describe("withTrustedOrigin", () => {
  it("moves a redirect onto the configured origin, keeping path and query", () => {
    const out = withTrustedOrigin(new URL("http://localhost:3100/login?next=%2Fadmin"), { NEXTAUTH_URL: CONFIGURED });
    expect(out.href).toBe("http://127.0.0.1:3100/login?next=%2Fadmin");
  });
  it("leaves the URL unchanged when no origin is configured", () => {
    expect(withTrustedOrigin(new URL("http://localhost:3100/login"), {}).href).toBe("http://localhost:3100/login");
  });
});

describe("assertSameOriginJson with a configured origin", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("accepts the browser's real origin when the server sees itself as localhost", () => {
    vi.stubEnv("NEXTAUTH_URL", CONFIGURED);
    expect(csrfCode(() => assertSameOriginJson(jsonPost("http://localhost:3100/api/x", { origin: CONFIGURED, "sec-fetch-site": "same-origin" })))).toBeNull();
  });

  it("still accepts the request's own origin (no deployment becomes stricter)", () => {
    vi.stubEnv("NEXTAUTH_URL", CONFIGURED);
    expect(csrfCode(() => assertSameOriginJson(jsonPost("https://alias.example.org/api/x", { origin: "https://alias.example.org" })))).toBeNull();
  });

  it("refuses any other origin", () => {
    vi.stubEnv("NEXTAUTH_URL", CONFIGURED);
    expect(csrfCode(() => assertSameOriginJson(jsonPost("http://localhost:3100/api/x", { origin: "http://evil.invalid" })))).toBe("CSRF_ORIGIN_MISMATCH");
  });

  it("never trusts a forwarded host header", () => {
    vi.stubEnv("NEXTAUTH_URL", CONFIGURED);
    const req = jsonPost("http://localhost:3100/api/x", { origin: "http://evil.invalid", "x-forwarded-host": "evil.invalid", "x-forwarded-proto": "http" });
    expect(csrfCode(() => assertSameOriginJson(req))).toBe("CSRF_ORIGIN_MISMATCH");
  });

  it("an unusable NEXTAUTH_URL adds nothing: only the request's own origin is accepted", () => {
    vi.stubEnv("NEXTAUTH_URL", "https://user:pw@evil.invalid");
    expect(csrfCode(() => assertSameOriginJson(jsonPost("http://localhost:3100/api/x", { origin: "https://evil.invalid" })))).toBe("CSRF_ORIGIN_MISMATCH");
    expect(csrfCode(() => assertSameOriginJson(jsonPost("http://localhost:3100/api/x", { origin: "http://localhost:3100" })))).toBeNull();
  });

  it("keeps the other CSRF checks first (content type, fetch site, missing origin)", () => {
    vi.stubEnv("NEXTAUTH_URL", CONFIGURED);
    const plain = new Request("http://localhost:3100/api/x", { method: "POST", headers: { "content-type": "text/plain", origin: CONFIGURED }, body: "{}" });
    expect(csrfCode(() => assertSameOriginJson(plain))).toBe("CSRF_CONTENT_TYPE");
    expect(csrfCode(() => assertSameOriginJson(jsonPost("http://localhost:3100/api/x", { origin: CONFIGURED, "sec-fetch-site": "cross-site" })))).toBe("CSRF_FETCH_SITE");
    expect(csrfCode(() => assertSameOriginJson(jsonPost("http://localhost:3100/api/x", {})))).toBe("CSRF_ORIGIN_MISSING");
  });
});

describe("middleware redirects use the configured origin", () => {
  beforeEach(() => vi.mocked(getToken).mockResolvedValue(null));
  afterEach(() => vi.unstubAllEnvs());

  it.each([["/admin", "/login?next=%2Fadmin"], ["/platform", "/login?next=%2Fplatform"], ["/moe/dashboard", "/moe/login"]])(
    "%s before sign-in redirects onto the configured origin", async (path, target) => {
      vi.stubEnv("NEXTAUTH_URL", CONFIGURED);
      const res = await middleware(new NextRequest(new URL(path, "http://localhost:3100")));
      expect(res.headers.get("location")).toBe(`${CONFIGURED}${target}`);
    });

  it("without a configured origin the redirect keeps the request origin (unchanged behaviour)", async () => {
    vi.stubEnv("NEXTAUTH_URL", "");
    const res = await middleware(new NextRequest(new URL("/admin", "http://localhost:3100")));
    expect(res.headers.get("location")).toBe("http://localhost:3100/login?next=%2Fadmin");
  });
});
