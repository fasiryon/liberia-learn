import { requireRole, type SessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isDistrictIntelligenceEnabled } from "@/lib/serverFlags";
import { decideDistrictAuthority, type DistrictAuthorityRefusal } from "@/lib/district/authority";

/**
 * CoS-F-DA1 (Atlas design 12-17). Server-side gate for the /district portal and any district-portal API.
 * requireRole("DISTRICT_ADMIN") already enforces the session: active account, privileged MFA when enforced, fresh
 * auth time and revocation (lib/auth.ts requireUser). On top, the district comes ONLY from one live governed
 * DistrictAdminAssignment; never from the user's school, the school's district or any request parameter.
 * MOE_DISTRICT_ADMIN is a separate role and is not admitted here.
 */
export class DistrictPortalDenied extends Error {
  readonly status = 403;
  constructor(readonly reason: DistrictAuthorityRefusal) {
    super("District portal access denied");
    this.name = "DistrictPortalDenied";
  }
}

export type DistrictPortalContext = { user: SessionUser; assignmentId: string; districtId: string; tenantId: string };

export async function requireDistrictPortalUser(nowMs = Date.now()): Promise<DistrictPortalContext> {
  // Same release flag as the existing district APIs: off means the portal does not exist (404), before any session read.
  if (!isDistrictIntelligenceEnabled()) throw Object.assign(new Error("Not found"), { status: 404 });
  const user = await requireRole("DISTRICT_ADMIN");
  return districtAssignmentFor(user, nowMs);
}

export async function districtAssignmentFor(user: SessionUser, nowMs = Date.now()): Promise<DistrictPortalContext> {
  const rows = await prisma.districtAdminAssignment.findMany({
    where: { userId: user.id },
    select: {
      id: true, districtId: true, tenantId: true, status: true, revokedAt: true, expiresAt: true,
      district: { select: { id: true, tenantId: true, isActive: true } },
    },
  });
  const decision = decideDistrictAuthority(user, rows, nowMs);
  if ("reason" in decision) throw new DistrictPortalDenied(decision.reason);
  return { user, assignmentId: decision.assignmentId, districtId: decision.districtId, tenantId: decision.tenantId };
}

export type DistrictSummary = {
  districtName: string;
  region: string;
  schools: { name: string; students: number; teachers: number }[];
  totals: { schools: number; students: number; teachers: number };
};

/**
 * Read-only aggregates for the schools in the authorized district and tenant. Counts only: no individual records,
 * no national view, no writes.
 */
export async function loadDistrictSummary(ctx: Pick<DistrictPortalContext, "districtId" | "tenantId">): Promise<DistrictSummary> {
  const district = await prisma.district.findFirst({
    where: { id: ctx.districtId, tenantId: ctx.tenantId, isActive: true },
    select: { name: true, region: true, schools: { where: { status: "ACTIVE" }, select: { id: true, name: true }, orderBy: { name: "asc" } } },
  });
  if (!district) throw new DistrictPortalDenied("DISTRICT_INACTIVE");
  const schoolIds = district.schools.map((school) => school.id);
  const counts = schoolIds.length
    ? await prisma.user.groupBy({
        by: ["schoolId", "role"],
        where: { schoolId: { in: schoolIds }, role: { in: ["STUDENT", "TEACHER"] } },
        _count: { _all: true },
      })
    : [];
  const countOf = (schoolId: string, role: string) =>
    counts.find((row) => row.schoolId === schoolId && row.role === role)?._count._all ?? 0;
  const schools = district.schools.map((school) => ({
    name: school.name, students: countOf(school.id, "STUDENT"), teachers: countOf(school.id, "TEACHER"),
  }));
  return {
    districtName: district.name,
    region: district.region,
    schools,
    totals: {
      schools: schools.length,
      students: schools.reduce((sum, school) => sum + school.students, 0),
      teachers: schools.reduce((sum, school) => sum + school.teachers, 0),
    },
  };
}
