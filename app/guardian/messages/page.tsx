import { redirect } from "next/navigation";
import { NoChild } from "@/components/parent/NoChild";
import { ParentMessages } from "@/components/parent/ParentMessages";
import { childTeachers, known } from "@/lib/guardian/childSchool";
import { parentVisitor } from "@/lib/guardian/parentVisitor";
import { isGuardianDashboardEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

export default async function GuardianMessagesPage() {
  const { children, child } = await parentVisitor();
  if (!isGuardianDashboardEnabled()) redirect("/guardian/more");
  if (!children || !child) return <NoChild failed={!children} />;
  const lists = await Promise.all(children.map((row) => known(() => childTeachers(row))));
  return <ParentMessages child={child.id} family={children.map(({ id, first, name }, index) => ({ id, name: children.some((other) => other.id !== id && other.first === first) ? name : first, teachers: lists[index] }))} />;
}
