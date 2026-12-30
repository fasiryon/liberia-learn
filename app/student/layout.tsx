import { cookies } from "next/headers";
import { getSchoolColour } from "@/lib/branding";
import { STUDENT_MODE_COOKIE, studentMode } from "@/lib/student/schoolTheme";
import SyncManager from "./SyncManager";
import RetentionOfflineManager from "./RetentionOfflineManager";
import { isAdaptiveEngineEnabled, isExamSystemEnabled } from "@/lib/serverFlags";
import { isDretEnabled } from "@/lib/retention/scheduleItems";
import { RetentionOfflineProvider } from "@/lib/retention/offlineContext";
import OfflineBanner from "./OfflineBanner";
import GlobalAssistantMount from "@/components/rag/GlobalAssistantMount";
import { LegalFooter } from "@/components/LegalFooter";
import { getOptionalUser } from "@/lib/auth";
import { enforceAdmittedSession } from "@/lib/auth/admittedSession";
import { prisma } from "@/lib/db";
import { PushPermissionPrompt } from "@/components/PushPermissionPrompt";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { StudentTourMount } from "@/components/tours/TourMount";
import { PrivacyGateMount } from "@/components/PrivacyGateMount";
import { StudentAccessibilityControl } from "@/components/student/StudentAccessibilityControl";
import { StudentShellV2, StudentOptionalPrompts } from "@/components/student/StudentShellV2";

const A11Y_ENABLED = process.env.NEXT_PUBLIC_ENABLE_ACCESSIBILITY_MODE === "true";

export default async function StudentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getOptionalUser();
  // U1: middleware admitted a signed token, but the server session is gone (revoked, disabled, changed or unverifiable).
  enforceAdmittedSession(user);
  const isPlatformAdmin = user?.isPlatformAdmin === true;

  let showPrivacyGate = false;
  let showTour = false;
  let grade: number | null = null;

  if (user?.role === "STUDENT") {
    const record = await prisma.user.findUnique({
      where: { id: user.id },
      select: { privacyAcceptedAt: true, tourCompletedAt: true },
    });
    showPrivacyGate = !record?.privacyAcceptedAt;
    showTour = !!record?.privacyAcceptedAt && !record?.tourCompletedAt;
    const student = await prisma.student.findFirst({ where: { userId: user.id, user: { schoolId: user.schoolId } }, select: { currentGrade: true } });
    grade = student?.currentGrade ?? null;
  }

  // The school comes from the signed-in account only. A failed read leaves our own colour.
  const colour = await getSchoolColour(user?.schoolId ?? null).catch(() => null);
  const closed = [...(isAdaptiveEngineEnabled() ? [] : ["/student/adaptive"]), ...(isExamSystemEnabled() ? [] : ["/student/exams"])];
  const initialMode = studentMode(cookies().get(STUDENT_MODE_COOKIE)?.value);

  return (
    <StudentShellV2 colour={colour} initialMode={initialMode} identity={{ name: user?.name ?? "Learner", grade, userId: user?.id ?? "", schoolId: user?.schoolId ?? null, closed }} utilities={<>
      <LegalFooter variant="portal" />
      <StudentOptionalPrompts><GlobalAssistantMount positionClassName="bottom-40 right-4" /></StudentOptionalPrompts>
      <SyncManager isPlatformAdmin={isPlatformAdmin} />
      <RetentionOfflineManager enabled={user?.role === "STUDENT" && isDretEnabled()} />
      <StudentOptionalPrompts><PushPermissionPrompt /><PwaInstallPrompt /></StudentOptionalPrompts>
      <PrivacyGateMount showGate={showPrivacyGate} />
      <StudentOptionalPrompts><StudentTourMount showTour={showTour} /></StudentOptionalPrompts>
      {A11Y_ENABLED && <StudentAccessibilityControl />}
    </>}>
      <OfflineBanner />
      <RetentionOfflineProvider enabled={user?.role === "STUDENT" && isDretEnabled()} userId={user?.id ?? null} schoolId={user?.schoolId ?? null}>
        {children}
      </RetentionOfflineProvider>
    </StudentShellV2>
  );
}
