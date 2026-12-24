// route-policy: auth=session; scope=tenant; authority=school-admin-own-school; rationale=read and set the school's authoritative scheduling configuration (model + A/B rotation) for the admin's own school only; rotation classes must belong to that school; every change audited in the same transaction
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors/apiErrorHandler";
import { assertSameOriginJson } from "@/lib/security/sameOrigin";
import { resolveAdminSchoolScope } from "@/lib/records/schoolOperations";
import { ScheduleConfigError, readScheduleForAdmin, writeScheduleForAdmin } from "@/lib/timetable/schoolScheduleAdmin";

export const dynamic = "force-dynamic";

function assertAdmin(user: { role: string; isPlatformAdmin?: boolean }) {
  if (user.role !== "ADMIN" && !user.isPlatformAdmin) throw Object.assign(new Error("Forbidden"), { status: 403 });
}

export async function GET(req: NextRequest) {
  const requestId = randomUUID();
  try {
    const user = await requireUser();
    assertAdmin(user);
    const schoolId = resolveAdminSchoolScope(user, req.nextUrl.searchParams.get("schoolId"));
    const read = await readScheduleForAdmin(prisma, schoolId);
    return NextResponse.json({ schoolId, status: read.status, config: read.status === "OK" ? read.config : null });
  } catch (error) {
    return handleApiError(error, { requestId, route: "/api/admin/timetable/schedule-config", method: "GET" });
  }
}

export async function PUT(req: NextRequest) {
  const requestId = randomUUID();
  try {
    assertSameOriginJson(req); // SR-05: cookie-authenticated state change
    const user = await requireUser();
    assertAdmin(user);
    const body = (await req.json().catch(() => null)) as { schoolId?: string; config?: unknown } | null;
    const schoolId = resolveAdminSchoolScope(user, body?.schoolId ?? null);
    const config = await writeScheduleForAdmin(prisma as any, { schoolId, actorId: user.id, config: body?.config, traceId: requestId });
    return NextResponse.json({ schoolId, status: "OK", config });
  } catch (error) {
    if (error instanceof ScheduleConfigError) return NextResponse.json({ error: error.message }, { status: error.status });
    return handleApiError(error, { requestId, route: "/api/admin/timetable/schedule-config", method: "PUT" });
  }
}
