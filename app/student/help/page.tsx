import { StudentHelp } from "@/components/student/StudentHelp";
import { requireRole } from "@/lib/auth";
import { isAiHelperOpen } from "@/lib/ai/helperOpen";

export const dynamic = "force-dynamic";

export default async function StudentHelpPage() {
  await requireRole("STUDENT");
  return <StudentHelp tutor={await isAiHelperOpen()} />;
}
