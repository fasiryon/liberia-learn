import { NoChild } from "@/components/parent/NoChild";
import { ParentAttendance } from "@/components/parent/ParentAttendance";
import { addDays, dayOf } from "@/lib/guardian/childAttendance";
import { awayWithoutWord, childAttendance, childTeachers, known } from "@/lib/guardian/childSchool";
import { parentVisitor } from "@/lib/guardian/parentVisitor";
import { isGuardianDashboardEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

export default async function GuardianAttendancePage({ searchParams }: { searchParams?: Promise<{ month?: string }> }) {
  const { id, children, child } = await parentVisitor();
  if (!children || !child) return <NoChild failed={!children} />;
  const asked = (await searchParams)?.month, today = dayOf(new Date()), thisMonth = today.slice(0, 7);
  const month = asked && /^20\d\d-(0[1-9]|1[0-2])$/.test(asked) && asked <= thisMonth ? asked : thisMonth;
  const next = addDays(`${month}-28`, 7).slice(0, 7);
  const [days, away, teachers] = await Promise.all([known(() => childAttendance(child, `${month}-01`, `${next}-01`)), known(() => awayWithoutWord(id, child)), known(() => childTeachers(child))]);
  return <ParentAttendance key={child.id} family={children} child={child} month={month} newer={month < thisMonth ? next : null} older={addDays(`${month}-01`, -1).slice(0, 7)} days={days} away={away} teachers={teachers ?? []} canWrite={isGuardianDashboardEnabled()} />;
}
