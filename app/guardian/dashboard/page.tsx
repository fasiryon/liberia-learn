import { redirect } from "next/navigation";
import { NoChild } from "@/components/parent/NoChild";
import { ParentHome } from "@/components/parent/ParentHome";
import { childHome } from "@/lib/guardian/childSchool";
import { parentVisitor } from "@/lib/guardian/parentVisitor";
import { isGuardianDashboardEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

export default async function GuardianHomePage() {
  const { id, children, child } = await parentVisitor();
  if (!isGuardianDashboardEnabled()) redirect("/guardian/more");
  if (!children || !child) return <NoChild failed={!children} />;
  return <ParentHome family={children} child={child} home={await childHome(id, child)} />;
}
