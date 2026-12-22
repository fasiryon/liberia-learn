/**
 * CoS 12-22 (option A, condition 2). The H browser run now uses http://localhost:3100, where Next's own rewrite always
 * yields the expected origin, so the browser test alone cannot tell our redirect code from Next's. This pins both halves
 * on the real modules, exactly as next/dist/server/web/adapter.js (14.2.35, lines 242-257) treats a middleware redirect:
 *   - our middleware emits the CONFIGURED origin, and a hosted (non-loopback) origin passes Next's re-parse unchanged;
 *   - a loopback IP origin is rewritten by Next to "localhost" (the root cause of run 50958438295's spec:375 failure).
 * If a Next upgrade changes the rewrite, the second half fails and the H origin choice must be revisited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { NextURL } from "next/dist/server/web/next-url";
vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));
import { getToken } from "next-auth/jwt";
import { middleware } from "@/middleware";

/** What Next's adapter does with a middleware redirect Location when the hosts compare equal. */
function throughAdapter(location: string, requestUrl: string): string {
  const redirectURL = new NextURL(location, { forceLocale: false });
  return redirectURL.host === new NextURL(requestUrl).host ? String(redirectURL) : location;
}

async function anonymousRedirect(origin: string, path = "/admin") {
  vi.stubEnv("NEXTAUTH_URL", origin);
  const req = new NextRequest(new URL(path, origin), { headers: { host: new URL(origin).host } });
  const res = await middleware(req);
  return { status: res?.status, location: res?.headers.get("location") ?? "" };
}

beforeEach(() => { vi.mocked(getToken).mockResolvedValue(null); });
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("middleware redirects keep the configured origin; Next rewrites only loopback IPs", () => {
  it("hosted origin: our redirect is on the configured origin and Next leaves it unchanged", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const origin = "https://app.synthetic.example";
    const { status, location } = await anonymousRedirect(origin);
    expect(status).toBe(307);
    expect(location).toBe(`${origin}/login?next=%2Fadmin`);
    expect(throughAdapter(location, `${origin}/admin`)).toBe(location);
  });

  it("loopback IP origin: our redirect names 127.0.0.1, and Next's adapter rewrites it to localhost (pinned)", async () => {
    const origin = "http://127.0.0.1:3100";
    const { status, location } = await anonymousRedirect(origin);
    expect(status).toBe(307);
    expect(location).toBe(`${origin}/login?next=%2Fadmin`);
    expect(throughAdapter(location, `${origin}/admin`)).toBe("http://localhost:3100/login?next=%2Fadmin");
  });

  it("localhost origin (the H run): our redirect and Next's result agree", async () => {
    const origin = "http://localhost:3100";
    const { location } = await anonymousRedirect(origin, "/platform");
    expect(location).toBe(`${origin}/login?next=%2Fplatform`);
    expect(throughAdapter(location, `${origin}/platform`)).toBe(location);
  });
});
