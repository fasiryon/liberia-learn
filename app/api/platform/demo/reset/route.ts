// route-policy: auth=session; scope=platform; authority=moe-platform-admin; rationale=demo only: production/staging need ALLOW_LIVE_DEMO_RESET; a deployed Preview (DEMO_MODE classifies as demo) is refused after authority unless that opt-in is set; resets validated demo schools only (DEMO_SCHOOL_IDS)
import { NextResponse } from "next/server";
import { requireMoePlatformAdmin } from "@/lib/moeAccess";
import { prisma } from "@/lib/db";
import {
  canRunDemoResetInCurrentEnv,
  isDemoMutationAllowedForDeployment,
  getDemoSchoolIdsFromEnv,
  resetDemoSchools,
  validateDemoSchoolIds,
} from "@/lib/demo/reset";

export async function POST() {
  try {
    if (!canRunDemoResetInCurrentEnv()) {
      return NextResponse.json(
        { error: "Live demo reset is not enabled in this environment" },
        { status: 403 }
      );
    }

    const actor = await requireMoePlatformAdmin();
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
      actorId: actor.id,
    });

    return NextResponse.json({
      success: true,
      message: "Demo data reset",
      schoolIds,
      actorId: actor.id,
      resetAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err?.status || 500 });
  }
}
