/**
 * CoS-F-DA1 (Atlas design 12-17): /district portal gate, routing and middleware.
 * The session layer (MFA, freshness, revocation) is requireRole's contract and is mocked here; what is tested is that
 * the portal adds the governed-assignment check on top, never reads scope from the request, and refuses safely.
 */
import { ingressRequest } from "@/__tests__/helpers/trustedIngress";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireRole = vi.fn();
const findMany = vi.fn();
vi.mock("@/lib/auth", () => ({ requireRole: (...roles: string[]) => requireRole(...roles) }));
vi.mock("@/lib/db", () => ({ prisma: { districtAdminAssignment: { findMany: (...a: unknown[]) => findMany(...a) } } }));
vi.mock("next-auth/jwt", () => ({ getToken: vi.fn() }));

import { getToken } from "next-auth/jwt";
import { DistrictPortalDenied, requireDistrictPortalUser } from "@/lib/district/portal";
import { resolveAppRedirect } from "@/lib/appHub";
import { middleware } from "../../middleware";

const NOW = Date.UTC(2026, 11, 18, 9, 0, 0);
const districtAdmin = { id: "u-da", role: "DISTRICT_ADMIN", schoolId: "school-in-other-district", isPlatformAdmin: false };
const liveRow = {
  id: "asg-1", districtId: "d-1", tenantId: "t-1", status: "ACTIVE", revokedAt: null, expiresAt: null,
  district: { id: "d-1", tenantId: "t-1", isActive: true },
};

describe("requireDistrictPortalUser", () => {
  beforeEach(() => {
    vi.stubEnv("ENABLE_DISTRICT_INTELLIGENCE", "true");
    requireRole.mockReset(); findMany.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("flag off: 404 before any session or database read", async () => {
    vi.stubEnv("ENABLE_DISTRICT_INTELLIGENCE", "false");
    await expect(requireDistrictPortalUser(NOW)).rejects.toMatchObject({ status: 404 });
    expect(requireRole).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it("requires the DISTRICT_ADMIN role through the session layer (MFA, freshness, revocation live there)", async () => {
    requireRole.mockResolvedValue(districtAdmin); findMany.mockResolvedValue([liveRow]);
    await requireDistrictPortalUser(NOW);
    expect(requireRole).toHaveBeenCalledWith("DISTRICT_ADMIN");
  });

  it("propagates session-layer refusals unchanged (signed out, pre-factor, stale or revoked)", async () => {
    for (const status of [401, 403, 503]) {
      requireRole.mockRejectedValueOnce(Object.assign(new Error("x"), { status }));
      await expect(requireDistrictPortalUser(NOW)).rejects.toMatchObject({ status });
    }
    expect(findMany).not.toHaveBeenCalled();
  });

  it("grants exactly the governed district, looked up by the session user id only", async () => {
    requireRole.mockResolvedValue(districtAdmin); findMany.mockResolvedValue([liveRow]);
    await expect(requireDistrictPortalUser(NOW)).resolves.toMatchObject({ districtId: "d-1", tenantId: "t-1", assignmentId: "asg-1" });
    expect(findMany.mock.calls[0][0].where).toEqual({ userId: "u-da" });
  });

  it.each([
    ["no binding (school affiliation alone)", [], "NO_BINDING"],
    ["revoked binding", [{ ...liveRow, status: "REVOKED", revokedAt: new Date(NOW - 1) }], "NO_BINDING"],
    ["two districts", [liveRow, { ...liveRow, id: "asg-2", districtId: "d-2", district: { id: "d-2", tenantId: "t-1", isActive: true } }], "AMBIGUOUS_BINDING"],
    ["wrong tenant", [{ ...liveRow, tenantId: "t-2" }], "TENANT_MISMATCH"],
    ["inactive district", [{ ...liveRow, district: { id: "d-1", tenantId: "t-1", isActive: false } }], "DISTRICT_INACTIVE"],
  ])("refuses with a 403 DistrictPortalDenied: %s", async (_name, rows, reason) => {
    requireRole.mockResolvedValue(districtAdmin); findMany.mockResolvedValue(rows);
    const err = await requireDistrictPortalUser(NOW).catch((e) => e);
    expect(err).toBeInstanceOf(DistrictPortalDenied);
    expect(err).toMatchObject({ status: 403, reason });
  });
});

describe("routing and scope sources", () => {
  it("/app sends a district admin to /district, platform admins still to /platform", () => {
    expect(resolveAppRedirect({ role: "DISTRICT_ADMIN", isPlatformAdmin: false } as any)).toBe("/district");
    expect(resolveAppRedirect({ role: "ADMIN", isPlatformAdmin: true } as any)).toBe("/platform");
    expect(resolveAppRedirect({ role: "MOE_DISTRICT_ADMIN", isPlatformAdmin: false } as any)).not.toBe("/district");
  });

  it("the portal never reads district scope from the request or the user's school", () => {
    const src = readFileSync("lib/district/portal.ts", "utf8") + readFileSync("app/district/page.tsx", "utf8");
    expect(src).not.toMatch(/searchParams|req\.url|headers\(|cookies\(|schoolId\s*:\s*user|user\.schoolId/);
  });

  it("the unreachable /platform district branch is gone", () => {
    const src = readFileSync("app/platform/page.tsx", "utf8") + readFileSync("app/platform/layout.tsx", "utf8");
    expect(src).not.toMatch(/role === "DISTRICT_ADMIN"/);
  });
});

describe("middleware /district gate", () => {
  afterEach(() => vi.unstubAllEnvs());
  const req = (path: string) => ingressRequest(new URL(path, "http://127.0.0.1:3100"));

  it("signed out: redirect to /login with next", async () => {
    vi.mocked(getToken).mockResolvedValue(null);
    const res = await middleware(req("/district"));
    expect(new URL(res.headers.get("location")!).pathname + new URL(res.headers.get("location")!).search).toBe("/login?next=%2Fdistrict");
  });

  it.each(["ADMIN", "MOE_DISTRICT_ADMIN", "TEACHER"])("role %s is sent to /unauthorized", async (role) => {
    vi.mocked(getToken).mockResolvedValue({ id: "u", authTime: Date.now(), credStamp: 0, role, isPlatformAdmin: false } as any);
    const res = await middleware(req("/district"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/unauthorized");
  });

  it("a platform admin is not admitted to /district either", async () => {
    vi.mocked(getToken).mockResolvedValue({ id: "u", authTime: Date.now(), credStamp: 0, role: "ADMIN", isPlatformAdmin: true } as any);
    const res = await middleware(req("/district"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/unauthorized");
  });

  it("a district admin token passes the middleware gate (the page then checks the assignment)", async () => {
    vi.mocked(getToken).mockResolvedValue({ id: "u", authTime: Date.now(), credStamp: 0, role: "DISTRICT_ADMIN", isPlatformAdmin: false } as any);
    const res = await middleware(req("/district"));
    expect(res.headers.get("location")).toBeNull();
  });
});
