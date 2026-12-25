// route-policy: auth=session; scope=national; authority=elevated; rationale=MOE aggregate; a district, or a country, with fewer than five placed pupils shows no figures, and free-text override reasons need five of the same
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isMoePortalEnabled } from "@/lib/serverFlags";
import { logAudit } from "@/lib/audit";
import { withRequestLogging } from "@/lib/logging/requestLogger";
import { isMoeSuperRole } from "@/lib/moe/rbac";

export const dynamic = "force-dynamic";

/** Small-cell rule shared with the MOE county dashboard (cohorts < 5 suppressed). */
const MIN_COHORT = 5;

function confidenceToScore(value: unknown) {
  const scores = {
    high: 90,
    medium: 70,
    low: 50,
  } as const;

  return typeof value === "string" ? (scores[value as keyof typeof scores] ?? null) : null;
}

async function placementsGET() {
  if (!isMoePortalEnabled()) {
    return NextResponse.json({ error: "MOE portal is disabled" }, { status: 404 });
  }

  const user = await requireUser();
  if (!user.isPlatformAdmin && !isMoeSuperRole(user.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const placements = await prisma.placementTest.findMany({
    include: {
      student: {
        include: {
          user: {
            select: {
              schoolId: true,
            },
          },
        },
      },
    },
  });

  const schools = await prisma.school.findMany({
    select: {
      id: true,
      districtId: true,
      district: true,
      District: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  const schoolMap = new Map(
    schools.map((school) => [
      school.id,
      {
        districtId: school.districtId ?? school.District?.id ?? "unassigned",
        districtName: school.District?.name ?? school.district ?? "Unassigned",
      },
    ])
  );

  const districtRollups = new Map<
    string,
    {
      districtId: string;
      districtName: string;
      studentsPlaced: number;
      reviewedCount: number;
      overriddenCount: number;
      confidenceScores: number[];
      overrideReasons: string[];
      bands: string[];
    }
  >();

  for (const placement of placements) {
    const schoolId = placement.student.user.schoolId ?? "unassigned";
    const district = schoolMap.get(schoolId) ?? { districtId: "unassigned", districtName: "Unassigned" };
    const confidence = confidenceToScore((placement.details as Record<string, unknown> | null)?.confidence);
    const entry =
      districtRollups.get(district.districtId) ??
      {
        districtId: district.districtId,
        districtName: district.districtName,
        studentsPlaced: 0,
        reviewedCount: 0,
        overriddenCount: 0,
        confidenceScores: [],
        overrideReasons: [],
        bands: [],
      };

    entry.studentsPlaced += 1;
    entry.bands.push(placement.band);
    if (placement.teacherDecision) entry.reviewedCount += 1;
    if (placement.teacherDecision === "overridden") entry.overriddenCount += 1;
    if (typeof confidence === "number") entry.confidenceScores.push(confidence);
    if (placement.teacherReason) entry.overrideReasons.push(placement.teacherReason);

    districtRollups.set(district.districtId, entry);
  }

  const byDistrict = Array.from(districtRollups.values()).map((entry) => {
    // A handful of placed pupils would show one child's result.
    if (entry.studentsPlaced < MIN_COHORT) {
      return {
        districtId: entry.districtId, districtName: entry.districtName, suppressed: true,
        studentsPlaced: null, reviewedCount: null, overrideRate: null, avgAiConfidence: null, topOverrideReason: null, warning: null,
      };
    }
    // No reviewed placements means the rate is unknown, not 0%.
    const overrideRate = entry.reviewedCount > 0 ? Math.round((entry.overriddenCount / entry.reviewedCount) * 100) : null;
    const reasonCounts = new Map<string, number>();
    for (const reason of entry.overrideReasons) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
    // Override reasons are free text written about one child. A reason is
    // published nationally only when enough overrides share it to be a
    // pattern rather than an individual learner's note.
    const topReasonEntry = Array.from(reasonCounts.entries()).sort((left, right) => right[1] - left[1])[0];
    const topOverrideReason =
      topReasonEntry && topReasonEntry[1] >= MIN_COHORT ? topReasonEntry[0] : null;

    return {
      districtId: entry.districtId,
      districtName: entry.districtName,
      suppressed: false,
      studentsPlaced: entry.studentsPlaced,
      reviewedCount: entry.reviewedCount,
      overrideRate,
      avgAiConfidence:
        entry.confidenceScores.length > 0
          ? Math.round(
              entry.confidenceScores.reduce((sum, value) => sum + value, 0) / entry.confidenceScores.length
            )
          : null,
      topOverrideReason,
      warning: overrideRate != null && overrideRate > 30 ? `AI may need recalibration for ${entry.districtName}` : null,
    };
  });

  // The country's figures use only the districts shown, so a hidden district cannot be worked out from them.
  const shown = Array.from(districtRollups.values()).filter((district) => district.studentsPlaced >= MIN_COHORT);
  const totalPlaced = shown.reduce((sum, district) => sum + district.studentsPlaced, 0);
  const bandCounts = new Map<string, number>();
  for (const band of shown.flatMap((district) => district.bands)) bandCounts.set(band, (bandCounts.get(band) ?? 0) + 1);
  const totalReviewed = shown.reduce((sum, district) => sum + district.reviewedCount, 0);
  const totalOverridden = shown.reduce((sum, district) => sum + district.overriddenCount, 0);
  const confidenceRows = byDistrict.filter((district) => typeof district.avgAiConfidence === "number");
  const averageAiConfidence =
    confidenceRows.length > 0
      ? Math.round(
          confidenceRows.reduce((sum, district) => sum + (district.avgAiConfidence ?? 0), 0) / confidenceRows.length
        )
      : null;
  const mostCommonPlacementBand =
    Array.from(bandCounts.entries()).sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;

  await logAudit({
    userId: user.id,
    action: "MOE_PLACEMENT_ANALYTICS_VIEW",
    resourceType: "national_placement_analytics",
  });

  return NextResponse.json({
    suppressed: placements.length > 0 && shown.length === 0,
    totalStudentsPlaced: placements.length > 0 && shown.length === 0 ? null : totalPlaced,
    averageAiConfidence,
    nationalOverrideRate: totalReviewed > 0 ? Math.round((totalOverridden / totalReviewed) * 100) : null,
    mostCommonPlacementBand,
    byDistrict,
  });
}

export const GET = withRequestLogging("/api/moe/placements", placementsGET);
