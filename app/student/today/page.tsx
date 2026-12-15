import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TodayV2 } from "@/components/student/TodayV2";
import { schoolDayEntryHref } from "@/lib/learner-experience/day/schoolDayEntry";
export const dynamic = "force-dynamic";
export default async function StudentTodayPage() {
  const user = await requireRole("STUDENT");
  // The School Day entry appears only when the existing pilot admission admits this student (same gate as /learn/day).
  return <TodayV2 schoolDayHref={await schoolDayEntryHref(prisma, user)} />;
}
