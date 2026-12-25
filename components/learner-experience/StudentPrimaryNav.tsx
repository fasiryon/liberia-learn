import Link from "next/link";
import { BookOpen, CalendarDays, ClipboardList, Ellipsis, FlaskConical, House, LifeBuoy, TrendingUp } from "lucide-react";
import { PHONE_MORE, STUDENT_PRIMARY_NAV, type PrimaryDestination } from "@/lib/learner-experience/studentNavigation";
import { ReserveBottomBar } from "./ReserveBottomBar";

const ICONS: Record<PrimaryDestination, typeof BookOpen> = { TODAY: House, SCHEDULE: CalendarDays, LEARN: BookOpen, HOMEWORK: ClipboardList, LABS: FlaskConical, PROGRESS: TrendingUp, HELP: LifeBuoy };

/**
 * The student tabs: a rail on wider screens, a bottom bar on phones, where the last three sit
 * under "More". Focused lesson and lab players hide it and keep their own way back.
 */
export function StudentPrimaryNav({ active, path }: { active: PrimaryDestination | null; path: string }) {
  const tab = (item: (typeof STUDENT_PRIMARY_NAV)[number]) => {
    const Icon = ICONS[item.id];
    return <Link href={item.href} aria-current={active === item.id ? "page" : undefined}><Icon size={24} aria-hidden="true" /><span>{item.label}</span></Link>;
  };
  const inMore = active != null && PHONE_MORE.includes(active);
  return <>
    <ReserveBottomBar height="calc(5rem + env(safe-area-inset-bottom, 0px))" query="(max-width: 767px)" />
    <nav aria-label="Student" className="pdv2-nav"><ul>
      {STUDENT_PRIMARY_NAV.map((item) => <li key={item.id} className={PHONE_MORE.includes(item.id) ? "pdv2-nav-wide" : undefined}>{tab(item)}</li>)}
      {/* A new page starts with the list closed. */}
      <li className="pdv2-nav-more"><details key={path}><summary data-active={inMore || undefined}><Ellipsis size={24} aria-hidden="true" /><span>More</span></summary>
        <ul>{STUDENT_PRIMARY_NAV.filter((item) => PHONE_MORE.includes(item.id)).map((item) => <li key={item.id}>{tab(item)}</li>)}</ul>
      </details></li>
    </ul></nav>
  </>;
}
