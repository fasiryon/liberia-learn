import { BookOpen, CalendarDays, ClipboardList, FlaskConical, House, LifeBuoy, TrendingUp } from "lucide-react";
import { PrimaryTabs } from "@/components/frame/PrimaryTabs";
import { PHONE_MORE, STUDENT_PRIMARY_NAV, type PrimaryDestination } from "@/lib/learner-experience/studentNavigation";

const ICONS: Record<PrimaryDestination, typeof BookOpen> = { TODAY: House, SCHEDULE: CalendarDays, LEARN: BookOpen, HOMEWORK: ClipboardList, LABS: FlaskConical, PROGRESS: TrendingUp, HELP: LifeBuoy };
const TABS = STUDENT_PRIMARY_NAV.map(({ id, label, href }) => ({ id, label, href, icon: ICONS[id] }));

/** The student tabs. Focused lesson and lab players hide them and keep their own way back. */
export function StudentPrimaryNav({ active, path }: { active: PrimaryDestination | null; path: string }) {
  return <PrimaryTabs label="Student" tabs={TABS} more={PHONE_MORE} active={active} path={path} />;
}
