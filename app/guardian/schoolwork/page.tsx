import { NoChild } from "@/components/parent/NoChild";
import { ParentSchoolwork } from "@/components/parent/ParentSchoolwork";
import { childSchoolwork, childSubjects, known } from "@/lib/guardian/childSchool";
import { parentVisitor } from "@/lib/guardian/parentVisitor";
import { isGuardianProgressViewEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

export default async function GuardianSchoolworkPage() {
  const { children, child } = await parentVisitor();
  if (!children || !child) return <NoChild failed={!children} />;
  const [work, subjects] = await Promise.all([known(() => childSchoolwork(child)), isGuardianProgressViewEnabled() ? known(() => childSubjects(child)) : undefined]);
  return <ParentSchoolwork family={children} child={child} work={work} subjects={subjects} now={new Date()} />;
}
