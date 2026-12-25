import { NoChild } from "@/components/parent/NoChild";
import { ParentReports } from "@/components/parent/ParentReports";
import { parentVisitor } from "@/lib/guardian/parentVisitor";

export const dynamic = "force-dynamic";

export default async function GuardianReportCardsPage() {
  const { children, child } = await parentVisitor();
  if (!children || !child) return <NoChild failed={!children} />;
  return <ParentReports key={child.id} family={children} child={child} />;
}
