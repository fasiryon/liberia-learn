import GlobalAssistantMount from "@/components/rag/GlobalAssistantMount";
import { getOptionalUser } from "@/lib/auth";
import { enforceAdmittedSession } from "@/lib/auth/admittedSession";
import { prisma } from "@/lib/db";
import { cookies } from "next/headers";
import { GuardianShell } from "@/app/guardian/GuardianShell";
import { ParentShell } from "@/components/parent/ParentShell";
import { MESSAGES_HREF } from "@/lib/guardian/parentNavigation";
import { isGuardianDashboardEnabled } from "@/lib/serverFlags";
import { STUDENT_MODE_COOKIE, studentMode } from "@/lib/student/schoolTheme";
import { PushPermissionPrompt } from "@/components/PushPermissionPrompt";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { GuardianTourMount } from "@/components/tours/TourMount";

export default async function GuardianLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getOptionalUser();
  // U1: middleware admitted a signed token, but the server session is gone (revoked, disabled, changed or unverifiable).
  enforceAdmittedSession(user);

  const showTour =
    user?.role === "GUARDIAN"
      ? !(
          await prisma.user.findUnique({
            where: { id: user.id },
            select: { tourCompletedAt: true },
          })
        )?.tourCompletedAt
      : false;

  const pages = (
    <GuardianShell enableWelcomeGate={user?.role === "GUARDIAN"}>
      {children}
    </GuardianShell>
  );
  // The school comes from the signed-in account only. A failed read leaves our own colour and no name.
  const [school, news] = user?.role === "GUARDIAN" ? await Promise.all([
    user.schoolId ? prisma.school.findUnique({ where: { id: user.schoolId }, select: { name: true, primaryHex: true } }).catch(() => null) : null,
    // Only what teachers wrote. A parent's own message stays unread until the teacher opens it.
    prisma.guardianMessage.count({ where: { guardianId: user.id, fromRole: "teacher", read: false } }).catch(() => 0),
  ]) : [null, 0];

  return (
    <>
      {user?.role === "GUARDIAN" ? (
        <ParentShell name={user.name ?? null} schoolName={school?.name ?? null} colour={school?.primaryHex ?? null} initialMode={studentMode(cookies().get(STUDENT_MODE_COOKIE)?.value)} news={news} off={isGuardianDashboardEnabled() ? [] : ["/guardian/dashboard", MESSAGES_HREF]}>
          {pages}
        </ParentShell>
      ) : pages}
      <GuardianTourMount showTour={!!showTour} />
      <GlobalAssistantMount />
      <PushPermissionPrompt />
      <PwaInstallPrompt />
    </>
  );
}
