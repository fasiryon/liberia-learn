// route-policy: auth=session; scope=platform; authority=platform-admin; rationale=a platform administrator only, and only when DEMO_SCHOOL_IDS is configured, attaches itself and a fixed list of well-known demo accounts that have NO school to the configured demo school (not limited to the caller's school); each attachment advances the account's credential version; refused on any deployed Preview/staging after authority and before body or data work (PREVIEW_IDENTITY_FROZEN)
import { NextResponse } from "next/server";
import { previewIdentityFrozen } from "@/lib/preview/identityFreeze";
import { requirePlatformAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { updateUserIdentity } from "@/lib/auth/sessionRevocation";

function getConfiguredDemoSchoolId() {
  return (process.env.DEMO_SCHOOL_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .find(Boolean);
}

/**
 * POST /api/admin/attach-demo-school
 * Attaches the calling admin (and optionally other null-schoolId demo users)
 * to the demo school. Platform administrators only. Idempotent.
 */
export async function POST() {
  try {
    const user = await requirePlatformAdmin();
    const frozen = previewIdentityFrozen();
    if (frozen) return frozen;
    const demoSchoolId = getConfiguredDemoSchoolId();

    if (!demoSchoolId) {
      return NextResponse.json(
        { error: "DEMO_SCHOOL_IDS not configured" },
        { status: 400 }
      );
    }

    const school = await prisma.school.findUnique({
      where: { id: demoSchoolId },
      select: { id: true, name: true },
    });
    if (!school) {
      return NextResponse.json(
        { error: "Demo school not found. Run onboarding first." },
        { status: 404 }
      );
    }

    const logs: string[] = [];
    logs.push(`Demo school: ${school.name} (${school.id})`);

    // Attach calling user if their schoolId is null
    const callingUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, schoolId: true },
    });

    if (callingUser && !callingUser.schoolId) {
      await updateUserIdentity(prisma, user.id, { schoolId: demoSchoolId }); // SR-07: version advances
      logs.push(`Attached ${callingUser.email} to demo school`);
    } else if (callingUser?.schoolId === demoSchoolId) {
      logs.push(`${callingUser.email} already on demo school`);
    } else {
      logs.push(`${callingUser?.email} has schoolId=${callingUser?.schoolId}, skipped`);
    }

    // Also attach other well-known demo users with null schoolId
    const demoEmails = [
      "admin@school.lr",
      "teacher@school.lr",
      "student@school.lr",
      "admin@liberialearn.lr",
    ];
    for (const email of demoEmails) {
      const u = await prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true, schoolId: true },
      });
      if (u && !u.schoolId) {
        await updateUserIdentity(prisma, u.id, { schoolId: demoSchoolId }); // SR-07: version advances
        logs.push(`Attached ${email} to demo school`);
      }
    }

    return NextResponse.json({ ok: true, schoolId: demoSchoolId, logs });
  } catch (err: any) {
    console.error("Attach demo school error:", err);
    return NextResponse.json(
      { error: err?.message ?? "Failed" },
      { status: err?.status ?? 500 }
    );
  }
}
