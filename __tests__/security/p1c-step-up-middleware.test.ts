import { ingressRequest } from "@/__tests__/helpers/trustedIngress";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));

import { getToken } from "next-auth/jwt";
import { middleware } from "../../middleware";

const mockGetToken = vi.mocked(getToken);
const originalEnforcement = process.env.PRIVILEGED_MFA_ENFORCEMENT_ENABLED;

function request(path: string, method = "GET", headers: Record<string, string> = {}) {
  return ingressRequest(new URL(path, "http://localhost"), { method, headers });
}

function token(overrides: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    id: "fixture-admin",
    authTime: now - 10_000,
    credStamp: 0,
    role: "ADMIN",
    isPlatformAdmin: false,
    authProvider: "auth0",
    mfaVerifiedAt: now - 10_000,
    assuranceExpiresAt: now + 60_000,
    ...overrides,
  } as any;
}

describe("P1-C middleware step-up backstop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PRIVILEGED_MFA_ENFORCEMENT_ENABLED = "true";
  });

  afterEach(() => {
    if (originalEnforcement === undefined) {
      delete process.env.PRIVILEGED_MFA_ENFORCEMENT_ENABLED;
    } else {
      process.env.PRIVILEGED_MFA_ENFORCEMENT_ENABLED = originalEnforcement;
    }
  });

  // Atlas 12-21: the return destination is the originating trusted page, never the API path (previously this test
  // expected any callbackUrl, which encoded the API path itself).
  it("returns 428 for a stale privileged export; the step-up URL returns to the originating page, never the API", async () => {
    mockGetToken.mockResolvedValue(token({ mfaVerifiedAt: Date.now() - 700_000 }));
    const response = await middleware(request("/api/admin/governance/exports/jobs?page=2", "GET", { referer: "http://localhost/admin/governance?tab=exports" }));
    expect(response.status).toBe(428);
    const body = await response.json();
    expect(body).toMatchObject({ code: "PRIVILEGED_STEP_UP_REQUIRED", stepUpUrl: "/auth/step-up?callbackUrl=%2Fadmin%2Fgovernance%3Ftab%3Dexports" });
    expect(decodeURIComponent(body.stepUpUrl)).not.toContain("/api/");
  });

  it("428 without a trusted page Referer carries no callback (role-hub default), never the API path", async () => {
    mockGetToken.mockResolvedValue(token({ mfaVerifiedAt: Date.now() - 700_000 }));
    for (const headers of [{}, { referer: "https://evil.invalid/admin" }, { referer: "http://localhost/api/admin/other" }]) {
      const response = await middleware(request("/api/admin/governance/exports/jobs?page=2", "GET", headers));
      expect(response.status).toBe(428);
      await expect(response.json()).resolves.toMatchObject({ code: "PRIVILEGED_STEP_UP_REQUIRED", stepUpUrl: "/auth/step-up" });
    }
  });

  it("a document navigation (link or form post) is sent to step-up with 303, returning to its page; the action is not replayed", async () => {
    mockGetToken.mockResolvedValue(token({ mfaVerifiedAt: Date.now() - 700_000 }));
    for (const method of ["GET", "POST"]) {
      const response = await middleware(request("/api/admin/governance/exports/jobs?page=2", method, {
        "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", referer: "http://localhost/admin/governance",
      }));
      expect(response.status, method).toBe(303);
      const location = new URL(response.headers.get("location")!);
      expect(`${location.pathname}${location.search}`).toBe("/auth/step-up?callbackUrl=%2Fadmin%2Fgovernance");
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
  });

  it("fetch callers (cors/same-origin mode, or no fetch metadata) still get the 428 JSON", async () => {
    mockGetToken.mockResolvedValue(token({ mfaVerifiedAt: Date.now() - 700_000 }));
    for (const headers of [{ "sec-fetch-mode": "cors", "sec-fetch-dest": "empty" }, { "sec-fetch-mode": "navigate", "sec-fetch-dest": "iframe" }, {}]) {
      const response = await middleware(request("/api/admin/governance/exports/jobs", "GET", headers));
      expect(response.status).toBe(428);
    }
  });

  it("allows a recent privileged assurance to reach the sensitive route", async () => {
    mockGetToken.mockResolvedValue(token());
    const response = await middleware(request("/api/admin/curriculum/approve", "POST"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("does not impose privileged MFA on an allowed non-privileged backstop caller", async () => {
    mockGetToken.mockResolvedValue({ id: "fixture-user", authTime: Date.now(), credStamp: 0, role: "TEACHER", isPlatformAdmin: false } as any);
    const response = await middleware(request("/api/admin/ops/approvals/request-1/approve", "POST"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("does not require step-up for a non-sensitive platform read", async () => {
    mockGetToken.mockResolvedValue(token({ isPlatformAdmin: true, mfaVerifiedAt: null }));
    const response = await middleware(request("/api/platform/stats"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});
