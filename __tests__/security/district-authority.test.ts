/**
 * CoS-F-DA1 (Atlas design 12-17): district authority only from one live, governed assignment; every other shape refused.
 */
import { describe, expect, it } from "vitest";
import { decideDistrictAuthority, type DistrictAssignmentRow } from "@/lib/district/authority";

const NOW = Date.UTC(2026, 11, 18, 9, 0, 0);
const districtAdmin = { role: "DISTRICT_ADMIN" };
const row = (over: Partial<DistrictAssignmentRow> = {}): DistrictAssignmentRow => ({
  id: "asg-1", districtId: "d-1", tenantId: "t-1", status: "ACTIVE", revokedAt: null, expiresAt: null,
  district: { id: "d-1", tenantId: "t-1", isActive: true }, ...over,
});

describe("decideDistrictAuthority", () => {
  it("one live assignment to an active district in the same tenant grants exactly that district", () => {
    expect(decideDistrictAuthority(districtAdmin, [row()], NOW)).toEqual({ ok: true, assignmentId: "asg-1", districtId: "d-1", tenantId: "t-1" });
  });

  it.each(["ADMIN", "MOE_DISTRICT_ADMIN", "MOE_OFFICIAL", "TEACHER", null])("role %s never gets district-portal authority, even with a row", (role) => {
    expect(decideDistrictAuthority({ role }, [row()], NOW)).toEqual({ ok: false, reason: "NOT_DISTRICT_ADMIN" });
  });

  it("no assignment at all is refused (school affiliation is not authority)", () => {
    expect(decideDistrictAuthority(districtAdmin, [], NOW)).toEqual({ ok: false, reason: "NO_BINDING" });
  });

  it.each([
    ["revoked status", row({ status: "REVOKED" })],
    ["revokedAt set while status still ACTIVE", row({ revokedAt: new Date(NOW - 1) })],
    ["expired", row({ expiresAt: new Date(NOW - 1) })],
    ["expiring exactly now", row({ expiresAt: new Date(NOW) })],
    ["pending, not yet approved", row({ status: "PENDING" })],
  ])("a stale or unapproved assignment (%s) is no binding", (_name, stale) => {
    expect(decideDistrictAuthority(districtAdmin, [stale], NOW)).toEqual({ ok: false, reason: "NO_BINDING" });
  });

  it("a future expiry still counts", () => {
    expect(decideDistrictAuthority(districtAdmin, [row({ expiresAt: new Date(NOW + 60_000) })], NOW).ok).toBe(true);
  });

  it("two live assignments to different districts are ambiguous and refused", () => {
    const second = row({ id: "asg-2", districtId: "d-2", district: { id: "d-2", tenantId: "t-1", isActive: true } });
    expect(decideDistrictAuthority(districtAdmin, [row(), second], NOW)).toEqual({ ok: false, reason: "AMBIGUOUS_BINDING" });
  });

  it("two live assignments to the same district are still refused (duplicate governance record)", () => {
    expect(decideDistrictAuthority(districtAdmin, [row(), row({ id: "asg-2" })], NOW)).toEqual({ ok: false, reason: "AMBIGUOUS_BINDING" });
  });

  it("a revoked old assignment next to one live assignment does not create ambiguity", () => {
    const old = row({ id: "asg-0", districtId: "d-9", status: "REVOKED", district: { id: "d-9", tenantId: "t-1", isActive: true } });
    expect(decideDistrictAuthority(districtAdmin, [old, row()], NOW).ok).toBe(true);
  });

  it("an inactive or missing district is refused", () => {
    expect(decideDistrictAuthority(districtAdmin, [row({ district: { id: "d-1", tenantId: "t-1", isActive: false } })], NOW))
      .toEqual({ ok: false, reason: "DISTRICT_INACTIVE" });
    expect(decideDistrictAuthority(districtAdmin, [row({ district: null })], NOW)).toEqual({ ok: false, reason: "DISTRICT_INACTIVE" });
  });

  it("a binding whose tenant disagrees with the district's tenant is refused (wrong tenant)", () => {
    expect(decideDistrictAuthority(districtAdmin, [row({ tenantId: "t-OTHER" })], NOW)).toEqual({ ok: false, reason: "TENANT_MISMATCH" });
  });
});
