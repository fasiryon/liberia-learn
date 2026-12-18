import { expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { resolveDistrictContext } from "@/lib/reporting/districtScope";
const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { districtAdminAssignment: { findMany } } }));
const user = { id: "actor", role: "DISTRICT_ADMIN", schoolId: "school" } as SessionUser;
const row = { id: "assignment", districtId: "d", tenantId: "t", status: "ACTIVE", district: { id: "d", tenantId: "t", isActive: true } };
const run = (query = "") => resolveDistrictContext({ user, searchParams: new URLSearchParams(query) });
it("resolves only the actor's assignment", async () => {
  findMany.mockResolvedValue([row]);
  await expect(run()).resolves.toEqual({ districtId: "d", tenantId: "t" });
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "actor" } }));
  await expect(run("districtId=d&districtId=other")).rejects.toMatchObject({ status: 403 });
});
it.each([[], [{ ...row, revokedAt: new Date() }], [{ ...row, tenantId: "other" }], [row, row]].map(rows => ({ rows })))("denies an invalid binding despite school affiliation", async ({ rows }) => {
  findMany.mockResolvedValue(rows);
  await expect(run()).rejects.toMatchObject({ status: 403 });
});
