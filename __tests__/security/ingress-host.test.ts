/**
 * Atlas 4df75459 canonical ingress (CoS 12-21): with a configured app origin, the middleware refuses any request
 * whose Host is missing or differs, before authentication; a matching Host proceeds. Forwarded headers never help.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));
import { getToken } from "next-auth/jwt";
import { middleware } from "@/middleware";
import { trustedIngressOrigin } from "@/lib/security/appOrigin";

const CONFIGURED = "http://localhost:3000";
const at = (host?: string, extra: Record<string, string> = {}) =>
  new NextRequest(new URL("/login", CONFIGURED), { headers: { ...(host ? { host } : {}), ...extra } });

beforeEach(() => { vi.stubEnv("NEXTAUTH_URL", CONFIGURED); vi.mocked(getToken).mockResolvedValue(null); });
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("canonical ingress host", () => {
  it("missing Host is refused with 403 before authentication", async () => {
    expect(trustedIngressOrigin(at())).toBeNull();
    const res = await middleware(at());
    expect(res?.status).toBe(403);
    expect(getToken).not.toHaveBeenCalled();
  });
  it("a different Host (even with a matching forwarded host) is refused with 403", async () => {
    const req = at("evil.invalid", { "x-forwarded-host": "localhost:3000", "x-forwarded-proto": "http" });
    expect(trustedIngressOrigin(req)).toBeNull();
    expect((await middleware(req))?.status).toBe(403);
  });
  it("same host name on a different port is refused", async () => {
    expect(trustedIngressOrigin(at("localhost"))).toBeNull();
  });
  it("a hosted deployment (VERCEL) with a plain-http origin is refused even with a matching Host", async () => {
    vi.stubEnv("VERCEL", "1");
    expect(trustedIngressOrigin(at("localhost:3000"))).toBeNull();
    expect((await middleware(at("localhost:3000")))?.status).toBe(403);
  });
  it("the configured Host proceeds past the ingress check", async () => {
    expect(trustedIngressOrigin(at("localhost:3000"))).toBe(CONFIGURED);
    expect((await middleware(at("localhost:3000")))?.status).not.toBe(403);
  });
});
