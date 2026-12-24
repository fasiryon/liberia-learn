import { districtAssignmentFor } from "@/lib/district/portal";
﻿import type { SessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function resolveDistrictContext(params: {
  user: SessionUser;
  searchParams: URLSearchParams;
}): Promise<{ districtId: string; tenantId: string }> {
  const { user, searchParams } = params;
  const requestedDistrictId = searchParams.get("districtId");

  if (user.role === "ADMIN" && user.isPlatformAdmin) {
    if (!requestedDistrictId) {
      throw Object.assign(new Error("districtId required"), { status: 400 });
    }
    const district = await prisma.district.findUnique({
      where: { id: requestedDistrictId, isActive: true },
      select: { id: true, tenantId: true },
    });
    if (!district) {
      throw Object.assign(new Error("district not found"), { status: 404 });
    }
    return { districtId: district.id, tenantId: district.tenantId };
  }

  if (user.role !== "DISTRICT_ADMIN" || user.isPlatformAdmin) {
    throw Object.assign(new Error("Forbidden"), { status: 403 });
  }
  const { districtId, tenantId } = await districtAssignmentFor(user);
  if (searchParams.getAll("districtId").some((requested) => requested !== districtId)) {
    throw Object.assign(new Error("Forbidden"), { status: 403 });
  }
  return { districtId, tenantId };
}
