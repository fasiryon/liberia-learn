/**
 * District-admin authority (CoS-F-DA1, Atlas design 12-17).
 *
 * District-wide authority comes ONLY from an explicit, governed DistrictAdminAssignment. A user's schoolId or a
 * school's districtId shows affiliation and never confers district authority. Exactly one ACTIVE, unrevoked,
 * unexpired assignment to an active district whose tenant matches the assignment is required; missing, ambiguous,
 * inactive, expired or conflicting bindings are refused. Scope never comes from request parameters.
 */
export type DistrictAssignmentRow = {
  id: string;
  districtId: string;
  tenantId: string;
  status: string;
  revokedAt: Date | null;
  expiresAt: Date | null;
  district: { id: string; tenantId: string; isActive: boolean } | null;
};

export type DistrictAuthorityRefusal =
  | "NOT_DISTRICT_ADMIN"
  | "NO_BINDING"
  | "AMBIGUOUS_BINDING"
  | "DISTRICT_INACTIVE"
  | "TENANT_MISMATCH";

export type DistrictAuthorityDecision =
  | { ok: true; assignmentId: string; districtId: string; tenantId: string }
  | { ok: false; reason: DistrictAuthorityRefusal };

function isLive(row: DistrictAssignmentRow, nowMs: number): boolean {
  if (row.status !== "ACTIVE" || row.revokedAt) return false;
  if (row.expiresAt && row.expiresAt.getTime() <= nowMs) return false;
  return true;
}

export function decideDistrictAuthority(
  user: { role?: string | null },
  rows: DistrictAssignmentRow[],
  nowMs = Date.now(),
): DistrictAuthorityDecision {
  if (user.role !== "DISTRICT_ADMIN") return { ok: false, reason: "NOT_DISTRICT_ADMIN" };
  const live = rows.filter((row) => isLive(row, nowMs));
  if (live.length === 0) return { ok: false, reason: "NO_BINDING" };
  if (new Set(live.map((row) => row.districtId)).size > 1 || live.length > 1) return { ok: false, reason: "AMBIGUOUS_BINDING" };
  const [row] = live;
  if (!row.district || !row.district.isActive) return { ok: false, reason: "DISTRICT_INACTIVE" };
  if (row.district.id !== row.districtId || row.district.tenantId !== row.tenantId) return { ok: false, reason: "TENANT_MISMATCH" };
  return { ok: true, assignmentId: row.id, districtId: row.districtId, tenantId: row.tenantId };
}
