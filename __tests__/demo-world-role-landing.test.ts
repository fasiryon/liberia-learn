// Deliverable G (owner 12-15): every demo-world role reaches its own home through the NORMAL login flow.
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ session: null as any }));
vi.mock("next-auth", () => ({ getServerSession: async () => nav.session }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Object.assign(Error("NEXT_REDIRECT"), { url }); } }));
vi.mock("@/lib/db", () => ({ prisma: { student: { findFirst: async () => null } } }));

const HOMES: Array<[string, boolean, string]> = [
  ["STUDENT", false, "/dashboard"], ["TEACHER", false, "/teacher"], ["ADMIN", false, "/admin"],
  ["GUARDIAN", false, "/guardian"], ["MOE_OFFICIAL", false, "/moe/dashboard"], ["ADMIN", true, "/platform"],
];

describe("post-login destination per demo-world role (shared /login)", () => {
  for (const [role, platform, home] of HOMES) it(`${platform ? "platform admin" : role} -> ${home}`, async () => {
    const { resolvePostLoginDestination } = await import("@/app/login/LoginClient");
    expect(resolvePostLoginDestination({ role, isPlatformAdmin: platform })).toBe(home);
  });
});

describe("managed (Auth0) administrator sign-in lands through the role hub, not a hard-coded /admin", () => {
  it("default is /app; a safe next wins; an unsafe next falls back to /app", async () => {
    const { managedAdminCallbackUrl } = await import("@/app/login/LoginClient");
    expect(managedAdminCallbackUrl(null)).toBe("/app");
    expect(managedAdminCallbackUrl("/platform/security")).toBe("/platform/security");
    for (const unsafe of ["https://evil.example/x", "//evil.example", "/\\evil.example"]) expect(managedAdminCallbackUrl(unsafe)).toBe("/app");
  });
  it("the managed button uses it (no literal /admin default left in the auth0 sign-in call)", async () => {
    const src = (await import("node:fs")).readFileSync("app/login/LoginClient.tsx", "utf8");
    expect(src).toContain('signIn("auth0", { callbackUrl: managedAdminCallbackUrl(nextUrl) })');
    expect(src).not.toMatch(/signIn\("auth0",[^)]*"\/admin"/);
  });
});

describe("step-up re-verification returns through the role hub when no callbackUrl is given", () => {
  it("default is /app; a safe callbackUrl wins; an unsafe one falls back to /app", async () => {
    const { safeCallbackUrl } = await import("@/app/auth/step-up/StepUpClient");
    expect(safeCallbackUrl(null)).toBe("/app");
    expect(safeCallbackUrl("/platform")).toBe("/platform");
    for (const unsafe of ["https://evil.example/x", "//evil.example", "/\\evil.example"]) expect(safeCallbackUrl(unsafe)).toBe("/app");
    // Atlas 12-21: never return to an API endpoint after step-up.
    for (const api of ["/api/platform/security/sessions/revoke", "/api", "/api?x=1", "/x/../api/y", "/./api/y", "/%2e/api/y", "/%2E%2E/api/y"]) expect(safeCallbackUrl(api)).toBe("/app");
    expect(safeCallbackUrl("/platform/apix")).toBe("/platform/apix");
  });
  it("no literal /admin default remains in the step-up client", async () => {
    const src = (await import("node:fs")).readFileSync("app/auth/step-up/StepUpClient.tsx", "utf8");
    expect(src).not.toContain(': "/admin"');
  });
});

describe("/dashboard forwards every non-student role to its own portal (never the student dashboard)", () => {
  const cases: Array<[string, string]> = [["TEACHER", "/teacher"], ["ADMIN", "/admin"], ["STUDENT", "/student/today"],
    ["GUARDIAN", "/guardian"], ["MOE_OFFICIAL", "/moe/dashboard"], ["DISTRICT_ADMIN", "/admin"]];
  for (const [role, target] of cases) it(`${role} -> ${target}`, async () => {
    nav.session = { user: { id: "u1", role } };
    const { default: DashboardPage } = await import("@/app/dashboard/page");
    await expect(DashboardPage()).rejects.toMatchObject({ url: target });
  });
});
