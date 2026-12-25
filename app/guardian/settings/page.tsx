import { requireRole } from "@/lib/auth";
import { ParentSettings } from "@/components/parent/ParentSettings";

export const dynamic = "force-dynamic";

export default async function GuardianSettingsPage() {
  await requireRole("GUARDIAN");
  return <ParentSettings />;
}
