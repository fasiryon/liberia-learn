import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  user: null as null | Record<string, unknown>,
  touched: vi.fn(),
  move: vi.fn(async () => ({})),
}));
/** Any data work at all is recorded. */
const prisma = vi.hoisted(() => ({ value: null as unknown }));
prisma.value = new Proxy({}, { get: (_, model) => new Proxy({}, { get: (_model, action) => async (...args: unknown[]) => {
  m.touched(`${String(model)}.${String(action)}`, args);
  return model === "school" ? { id: "demo-1", name: "Demo" } : null;
} }) });

vi.mock("@/lib/db", () => ({ prisma: prisma.value }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => (m.user ? { user: m.user } : null)) }));
vi.mock("@/lib/auth", () => {
  const signedIn = async () => { if (!m.user) throw Object.assign(new Error("Unauthorized"), { status: 401 }); return m.user; };
  return {
    authOptions: {},
    requireRole: async (role: string) => { const user = await signedIn(); if (user.role !== role) throw Object.assign(new Error("Forbidden"), { status: 403 }); return user; },
    requirePlatformAdmin: async () => { const user = await signedIn(); if (!user.isPlatformAdmin) throw Object.assign(new Error("Forbidden"), { status: 403 }); return user; },
  };
});
vi.mock("@/lib/auth/sessionRevocation", () => ({ updateUserIdentity: m.move }));
vi.mock("@/lib/preview/identityFreeze", () => ({ previewIdentityFrozen: () => null }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); }, useRouter: () => ({}), usePathname: () => "/admin" }));
vi.mock("@/components/DashboardTopBar", () => ({ DashboardTopBar: () => null }));
vi.mock("@/components/EventCalendar", () => ({ EventCalendar: () => null }));

const ROUTES = [
  ["seed-demo", () => import("@/app/api/admin/seed-demo/route")],
  ["attach-demo-school", () => import("@/app/api/admin/attach-demo-school/route")],
] as const;
const schoolAdmin = { id: "u1", role: "ADMIN", email: "head@example.org", schoolId: null, isPlatformAdmin: false };

describe("demo tools", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.stubEnv("DEMO_SCHOOL_IDS", "demo-1"); vi.spyOn(console, "error").mockImplementation(() => undefined); });

  it.each(ROUTES)("%s refuses everybody but a platform administrator, before any data work", async (_name, load) => {
    const { POST } = await load();
    for (const [user, status] of [[null, 401], [schoolAdmin, 403], [{ ...schoolAdmin, schoolId: "school-1" }, 403], [{ ...schoolAdmin, role: "TEACHER" }, 403]] as const) {
      m.user = user;
      expect((await POST()).status).toBe(status);
    }
    expect(m.touched).not.toHaveBeenCalled();
    expect(m.move).not.toHaveBeenCalled();
  });

  it.each(ROUTES)("%s still lets a platform administrator through", async (_name, load) => {
    m.user = { ...schoolAdmin, isPlatformAdmin: true };
    const { POST } = await load();
    expect((await POST()).status).not.toBe(403);
    expect(m.touched).toHaveBeenCalled();
  });

  it("the button is on the page of a platform administrator only", async () => {
    const { default: Page } = await import("@/app/admin/page");
    m.user = schoolAdmin;
    const school = renderToStaticMarkup(await Page());
    expect(school).toContain("No School Assigned");
    expect(school).not.toMatch(/demo school/i);
    m.user = { ...schoolAdmin, isPlatformAdmin: true };
    expect(renderToStaticMarkup(await Page())).toContain("Switch to Demo School");
  });
});
