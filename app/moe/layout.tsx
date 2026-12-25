// app/moe/layout.tsx
// Layout for all /moe/* pages.
// MOE portal operates at national scope — no school context, no tenant switcher.
import type { Metadata } from "next";
import { getServerSession } from "next-auth";
import { enforceAdmittedSession } from "@/lib/auth/admittedSession";
import { notFound } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { getMoePortalAllowlist, isMoePortalEnabled } from "@/lib/serverFlags";
import { prisma } from "@/lib/db";
import { OfficialTourMount } from "@/components/tours/TourMount";
import { MinistryShell } from "@/components/ministry/MinistryShell";
import { ministryPagesOff } from "@/lib/moe/ministrySwitches";
import { STUDENT_MODE_COOKIE, studentMode } from "@/lib/student/schoolTheme";
import { cookies } from "next/headers";

export const metadata: Metadata = {
  title: "Ministry pages – LiberiaLearn",
  description: "Totals for the schools that use LiberiaLearn",
};

function normalizeEmail(value?: string | null) {
  return (value ?? "").trim().toLowerCase();
}

function isAllowlisted(email: string, allowlist: string[]) {
  if (allowlist.length === 0) return true;
  const normalized = normalizeEmail(email);
  if (!normalized) return false;
  return allowlist.some((entry) => {
    const item = entry.trim().toLowerCase();
    if (!item) return false;
    if (item.includes("@")) return normalized === item;
    const domain = item.startsWith("@") ? item.slice(1) : item;
    return normalized.endsWith(`@${domain}`);
  });
}

export default async function MoeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isMoePortalEnabled()) {
    notFound();
  }

  const session = await getServerSession(authOptions);
  // U1: middleware admitted a signed token, but the server session is gone (revoked, disabled, changed or unverifiable).
  enforceAdmittedSession(session?.user ?? null, "/moe/login?reason=session_ended");
  const user = session?.user as {
    role?: string;
    name?: string | null;
    email?: string | null;
    isPlatformAdmin?: boolean;
  } | null;

  // No session — render children directly so /moe/login can display
  if (!user?.role) {
    return <>{children}</>;
  }

  const isMoeUser = user.role === "MOE_OFFICIAL" || user.isPlatformAdmin === true;
  const allowlist = getMoePortalAllowlist();

  if (!isMoeUser || !isAllowlisted(user.email ?? "", allowlist)) {
    return <>{children}</>;
  }

  const showTour = user.email
    ? !(
        await prisma.user.findUnique({
          where: { email: user.email },
          select: { tourCompletedAt: true },
        })
      )?.tourCompletedAt
    : false;

  return (
    <MinistryShell name={user.name ?? null} email={user.email ?? null} initialMode={studentMode(cookies().get(STUDENT_MODE_COOKIE)?.value)} off={ministryPagesOff(user)}>
      {children}
      <OfficialTourMount showTour={!!showTour} />
    </MinistryShell>
  );
}