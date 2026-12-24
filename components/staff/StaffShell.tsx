"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, CalendarDays, ChartColumn, ClipboardCheck, House, LifeBuoy, MessageSquare, Presentation, Settings, Users } from "lucide-react";
import { MenuDetails } from "@/components/frame/MenuDetails";
import { ModeSwitch } from "@/components/frame/ModeSwitch";
import { PrimaryTabs } from "@/components/frame/PrimaryTabs";
import { activeStaffTab, currentHref, PHONE_TABS, PLATFORM_LINKS, STAFF_TABS, type StaffLink, type StaffRole, type StaffTabId } from "@/lib/staff/staffNavigation";
import { themeStyle, type StudentMode } from "@/lib/student/schoolTheme";
import "@/components/student/StudentTheme.css";
import "./StaffShell.css";

const ICONS: Record<StaffTabId, typeof House> = { HOME: House, SCHEDULE: CalendarDays, CLASSES: Presentation, MARKING: ClipboardCheck, LESSONS: BookOpen, PEOPLE: Users, TIMETABLE: CalendarDays, MESSAGES: MessageSquare, REPORTS: ChartColumn, SETTINGS: Settings, HELP: LifeBuoy };
const MESSAGES = "/teacher/messages";

/** New messages from parents, as the old teacher menu counted them. Unknown counts as none shown. */
function useNewMessages(role: StaffRole) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (role !== "teacher") return;
    let open = true;
    fetch("/api/guardian/messages", { cache: "no-store" }).then((res) => (res.ok ? res.json() : [])).then((rows: Array<{ read: boolean; fromRole: string }>) => {
      if (open && Array.isArray(rows)) setCount(rows.filter((row) => !row.read && row.fromRole === "guardian").length);
    }).catch(() => undefined);
    return () => { open = false; };
  }, [role]);
  return count;
}

function Links({ title, links, path, news = 0 }: { title: string; links: readonly StaffLink[]; path: string; news?: number }) {
  const here = currentHref(links, path);
  return <nav className="staff-links" aria-label={title}><ul>{links.map(([label, href]) => <li key={href}>
    <Link href={href} aria-current={here === href ? "page" : undefined}>{label}{href === MESSAGES && news > 0 ? ` (${news} new)` : ""}</Link>
  </li>)}</ul></nav>;
}

type Props = { role: StaffRole; name: string | null; schoolName: string | null; platform: boolean; colour?: string | null; initialMode?: StudentMode; off?: readonly string[]; children: ReactNode };

/** `off` names pages that are switched off here, so that no link leads to a refusal. `colour` is the person's own school's. */
export function StaffShell({ role, name, schoolName, platform, colour = null, initialMode = "light", off = [], children }: Props) {
  const [mode, setMode] = useState<StudentMode>(initialMode);
  const path = usePathname() ?? "";
  const news = useNewMessages(role);
  const tabs = STAFF_TABS[role];
  const active = activeStaffTab(role, path);
  const tab = tabs.find((item) => item.id === active)!;
  const links: StaffLink[] = [[tab.id === "PEOPLE" || (role === "teacher" && tab.id === "CLASSES") ? "Pupils" : tab.label, tab.href], ...tab.links.filter(([, href]) => !off.includes(href))];
  return <div className="pdv2 pdv2-shell staff-shell" data-mode={mode} style={themeStyle(colour) as CSSProperties}>
    <a className="pdv2-skip" href="#staff-content">Skip to the page</a>
    <aside className="pdv2-rail">
      <Link className="pdv2-brand" href={tabs[0].href}><span aria-hidden="true" />LiberiaLearn</Link>
      <PrimaryTabs label={role === "teacher" ? "Teacher" : "Administrator"} path={path} active={active} more={tabs.slice(PHONE_TABS).map((item) => item.id)}
        tabs={tabs.map((item) => ({ id: item.id, label: item.label, href: item.href, tour: item.tour, icon: ICONS[item.id], count: item.id === "HELP" ? news : undefined }))} />
      <ModeSwitch mode={mode} onChange={setMode} />
      <MenuDetails className="staff-account" key={path}><summary>Account</summary><div>
        <p><strong>{name ?? "Signed in"}</strong>{schoolName && <span>{schoolName}</span>}</p>
        {role === "teacher" && <Link href="/teacher/profile">My profile</Link>}
        <a href="/signout">Sign out</a>
      </div></MenuDetails>
    </aside>
    <div className="pdv2-body" id="staff-content" tabIndex={-1}>
      {links.length > 1 && <Links title={`${tab.label} pages`} links={links} path={path} news={news} />}
      {platform && role === "admin" && active === "SETTINGS" && <div className="staff-platform"><h2>LiberiaLearn tools</h2><Links title="LiberiaLearn tools" links={PLATFORM_LINKS} path={path} /></div>}
      {children}
    </div>
  </div>;
}
