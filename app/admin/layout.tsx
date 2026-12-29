import { cookies } from "next/headers";
import { StaffShell } from "@/components/staff/StaffShell";
import { STUDENT_MODE_COOKIE, studentMode } from "@/lib/student/schoolTheme";
import { isExamSystemEnabled, isTrainingCenterEnabled } from "@/lib/serverFlags";
import GlobalAssistantMount from "@/components/rag/GlobalAssistantMount";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";
import { LegalFooter } from "@/components/LegalFooter";
import { AdminTourMount } from "@/components/tours/TourMount";
import { getOptionalUser } from "@/lib/auth";
import { enforceAdmittedSession } from "@/lib/auth/admittedSession";
import { prisma } from "@/lib/db";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getOptionalUser();
  // U1: middleware admitted a signed token, but the server session is gone (revoked, disabled, changed or unverifiable).
  enforceAdmittedSession(user);
  const showTour =
    user?.role === "ADMIN"
      ? !(
          await prisma.user.findUnique({
            where: { id: user.id },
            select: { tourCompletedAt: true },
          })
        )?.tourCompletedAt
      : false;

  // The school comes from the signed-in account only. A failed read leaves our own colour and no name.
  const school = user?.schoolId
    ? await prisma.school.findUnique({ where: { id: user.schoolId }, select: { name: true, primaryHex: true } }).catch(() => null)
    : null;
  const initialMode = studentMode(cookies().get(STUDENT_MODE_COOKIE)?.value);
  const off = [
    ...(isExamSystemEnabled() ? [] : ["/admin/exams"]),
    ...((await isAiHelperOpen()) ? [] : ["/admin/rag"]),
    ...(isTrainingCenterEnabled() ? [] : ["/admin/training/adoption"]),
  ];

  return (
    <StaffShell role="admin" name={user?.name ?? null} schoolName={school?.name ?? null} platform={user?.isPlatformAdmin === true} colour={school?.primaryHex ?? null} initialMode={initialMode} off={off}>
      <div className="staff-page">{children}</div>
      <LegalFooter variant="portal" />
      <AdminTourMount showTour={!!showTour} />
      <GlobalAssistantMount />
    </StaffShell>
  );
}
