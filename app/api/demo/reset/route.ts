// route-policy: auth=session; scope=platform; authority=platform-admin; rationale=demo only: production/staging need ALLOW_LIVE_DEMO_RESET; a deployed Preview (DEMO_MODE classifies as demo) is refused after authority unless that opt-in is set; resets validated demo schools only (DEMO_SCHOOL_IDS)
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  canRunDemoResetInCurrentEnv,
  isDemoMutationAllowedForDeployment,
  getDemoSchoolIdsFromEnv,
  resetDemoSchools,
  validateDemoSchoolIds,
} from "@/lib/demo/reset";

export async function POST(request: Request) {
  try {
    if (!canRunDemoResetInCurrentEnv()) {
      return NextResponse.json(
        { error: "Live demo reset is not enabled in this environment" },
        { status: 403 }
      );
    }

    // Require authenticated platform admin — removes plain-text secret dependency
    let actor;
    try {
      actor = await requireUser();
    } catch {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!actor.isPlatformAdmin) {
      return NextResponse.json({ error: "Platform admin required" }, { status: 403 });
    }
    if (!isDemoMutationAllowedForDeployment()) {
      return NextResponse.json({ error: "Not available in this environment" }, { status: 403 });
    }

    const schoolIds = getDemoSchoolIdsFromEnv();
    if (schoolIds.length === 0) {
      return NextResponse.json({ error: "DEMO_SCHOOL_IDS not configured" }, { status: 400 });
    }

    const unknownSchoolIds = validateDemoSchoolIds(schoolIds);
    if (unknownSchoolIds.length > 0) {
      return NextResponse.json(
        { error: `Unknown demo school IDs: ${unknownSchoolIds.join(", ")}` },
        { status: 400 }
      );
    }

    await resetDemoSchools({
      prisma,
      schoolIds,
      actorId: actor.id, // founder gate-3 R2: the DB deletes D-RET records only with this platform admin's audit row
    });

    return NextResponse.json({
      success: true,
      message: "Demo data reset",
      schoolIds,
      actorId: actor.id,
      resetAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("Demo reset failed:", error);
    return NextResponse.json(
      { error: error?.message ?? "Demo reset failed" },
      { status: error?.status ?? 500 }
    );
  }
}
