// A school administrator reads reports and audit rows of the own school only, also when the address is called directly.
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ me: {} as Record<string, unknown>, asked: [] as unknown[], fields: {} as Record<string, any>, redirect: vi.fn((to: string) => { throw new Error(`redirect ${to}`); }) }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => m.me, requireRole: async () => m.me }));
vi.mock("next/navigation", () => ({ redirect: m.redirect }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/serverFlags", () => ({ isGovCircuitBreakerTripped: () => false, isGovAuditSearchEnabled: () => true }));
vi.mock("@/lib/db", () => {
  const table = { count: async (query: { where: unknown }) => { m.asked.push(query.where); return 0; }, findMany: async (query: { where: unknown; select?: Record<string, unknown> }) => { m.asked.push(query.where); if (query.select && "ipAddress" in query.select) m.fields = query.select; return []; } };
  return { prisma: { auditLog: table, exportRecord: table, aiInteractionLog: table, user: table, school: { count: async () => 1 } } };
});
import { GET as report } from "@/app/api/admin/governance/report/route";
import { GET as auditLog } from "@/app/api/admin/compliance/audit-log/route";
import { buildGovernanceReport } from "@/lib/governance/report";
import CompliancePage from "@/app/admin/compliance/page";

const ask = (query = "") => new NextRequest(`http://localhost/x${query}`);
const be = (role: string, schoolId: string | null, isPlatformAdmin = false) => { m.me = { id: "me", role, schoolId, isPlatformAdmin }; };
beforeEach(() => { m.asked = []; });

it.each(["", "?schoolId=school-2"])("a school administrator gets the report of the own school only (%s)", async (query) => {
  be("ADMIN", "school-1"); const res = await report(ask(query));
  expect(res.status).toBe(200); expect(await res.json()).toMatchObject({ scope: "school", schoolId: "school-1" });
  expect(m.asked.length).toBeGreaterThan(5); for (const where of m.asked) expect(JSON.stringify(where)).toContain("school-1");
});
it("an administrator without a school gets nothing", async () => {
  be("ADMIN", null);
  expect((await report(ask())).status).toBe(403); expect((await auditLog(ask())).status).toBe(403); await expect(CompliancePage({ searchParams: {} })).rejects.toThrow("redirect /admin");
  expect(m.asked).toEqual([]);
});
it.each<[string, boolean]>([["MOE_OFFICIAL", false], ["MOE_SUPER_ADMIN", false], ["ADMIN", true]])("the national report stays open to %s, platform administrator %s", async (role, platform) => {
  be(role, null, platform); const res = await report(ask()); expect(res.status).toBe(200); expect((await res.json()).scope).toBe("national");
});
it.each<[string, string | null, boolean, boolean]>([["MOE_OFFICIAL", null, false, false], ["MOE_SUPER_ADMIN", null, false, false], ["ADMIN", null, true, true], ["ADMIN", "school-1", false, true]])("%s of school %s, platform administrator %s: staff email and IP address are read: %s", async (role, schoolId, platform, named) => {
  be(role, schoolId, platform); await report(ask()); expect([m.fields.ipAddress, m.fields.user.select.email, m.fields.user.select.role]).toEqual([named, named, true]);
});
it.each(["ADMIN", "TEACHER"])("the report itself refuses the whole country to a %s, whoever calls it", async (role) => {
  await expect(buildGovernanceReport({ viewer: { id: "me", role, schoolId: "school-1" } })).rejects.toMatchObject({ status: 403 }); expect(m.asked).toEqual([]);
});
