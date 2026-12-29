import { cookies } from "next/headers";
import { TeacherShell } from "@/app/teacher/TeacherShell";
import GlobalAssistantMount from "@/components/rag/GlobalAssistantMount";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";
import { getOptionalUser } from "@/lib/auth";
import { enforceAdmittedSession } from "@/lib/auth/admittedSession";
import { prisma } from "@/lib/db";
import { PushPermissionPrompt } from "@/components/PushPermissionPrompt";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { TeacherTourMount } from "@/components/tours/TourMount";
import { StaffShell } from "@/components/staff/StaffShell";
import { STUDENT_MODE_COOKIE, studentMode } from "@/lib/student/schoolTheme";
import { isExamSystemEnabled, isTrainingCenterEnabled, isTeacherIntelligenceDashboardEnabled } from "@/lib/serverFlags";

/**
 * Teacher layout — server component.
 *
 * Wraps all /teacher/* pages with the TeacherShell client component,
 * which injects the floating Help toolbar and GuidedOnboarding overlay
 * when the corresponding feature flags are enabled.
 *
 * Mirrors the pattern used in app/student/layout.tsx.
 */
export default async function TeacherLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getOptionalUser();
  // U1: middleware admitted a signed token, but the server session is gone (revoked, disabled, changed or unverifiable).
  enforceAdmittedSession(user);
  const needsWelcome =
    user?.role === "TEACHER"
      ? !(
          await prisma.teacherProfile.findUnique({
            where: { userId: user.id },
            select: { isOnboarded: true },
          })
        )?.isOnboarded
      : false;

  const showTour =
    user?.role === "TEACHER"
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
    ...(isExamSystemEnabled() ? [] : ["/teacher/exams"]),
    ...((await isAiHelperOpen()) ? [] : ["/teacher/rag"]),
    ...(isTrainingCenterEnabled() ? [] : ["/teacher/training", "/teacher/training/completion-record"]),
    ...(isTeacherIntelligenceDashboardEnabled() ? [] : ["/teacher/intelligence"]),
  ];

  return (
    <StaffShell role="teacher" name={user?.name ?? null} schoolName={school?.name ?? null} platform={user?.isPlatformAdmin === true} colour={school?.primaryHex ?? null} initialMode={initialMode} off={off}>
      <div className="staff-page"><TeacherShell needsWelcome={needsWelcome}>{children}</TeacherShell></div>
      <TeacherTourMount showTour={!!showTour} />
      <GlobalAssistantMount />
      <PushPermissionPrompt />
      <PwaInstallPrompt />
    </StaffShell>
  );
}
