import { StudentHelp } from "@/components/student/StudentHelp";
import { requireRole } from "@/lib/auth";
import { isRagTutorEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

export default async function StudentHelpPage() {
  await requireRole("STUDENT");
  return <StudentHelp tutor={isRagTutorEnabled()} />;
}
