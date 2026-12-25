"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarCheck, ChartColumn, Ellipsis, House, MessageSquare, NotebookPen } from "lucide-react";
import { MenuDetails } from "@/components/frame/MenuDetails";
import { ModeSwitch } from "@/components/frame/ModeSwitch";
import { ReserveBottomBar } from "@/components/learner-experience/ReserveBottomBar";
import { activeParentTab, hasParentMenu, PARENT_TABS, type ParentTabId } from "@/lib/guardian/parentNavigation";
import { themeStyle, type StudentMode } from "@/lib/student/schoolTheme";
import "@/components/student/StudentTheme.css";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffShell.css";
import "./Parent.css";

const ICONS: Record<ParentTabId, typeof House> = { HOME: House, WORK: NotebookPen, ATTENDANCE: CalendarCheck, MESSAGES: MessageSquare, REPORTS: ChartColumn, MORE: Ellipsis };
type Props = { name: string | null; schoolName: string | null; colour?: string | null; initialMode?: StudentMode; news?: number; off?: readonly string[]; children: ReactNode };

/** The approved parents' frame: five places on a phone, six beside the page on a computer. `off` names switched-off pages. */
export function ParentShell({ name, schoolName, colour = null, initialMode = "light", news = 0, off = [], children }: Props) {
  const [mode, setMode] = useState<StudentMode>(initialMode);
  const path = usePathname() ?? "";
  if (!hasParentMenu(path)) return <>{children}</>;
  const active = activeParentTab(path);
  return <div className="pdv2 pdv2-shell staff-shell parent-shell" data-mode={mode} style={themeStyle(colour) as CSSProperties}>
    <a className="pdv2-skip" href="#parent-content">Skip to the page</a>
    <aside className="pdv2-rail">
      <Link className="pdv2-brand" href="/guardian/dashboard"><span aria-hidden="true" />LiberiaLearn</Link>
      <ReserveBottomBar height="calc(5rem + env(safe-area-inset-bottom, 0px))" query="(max-width: 767px)" />
      <nav className="pdv2-nav" aria-label="Parent"><ul>{PARENT_TABS.filter((tab) => !off.includes(tab.href)).map((tab) => {
        const Icon = ICONS[tab.id], count = tab.id === "MESSAGES" ? news : 0;
        return <li key={tab.id} className={tab.id === "REPORTS" ? "pdv2-nav-wide" : undefined}>
          {/* On a phone Reports is inside More, so More is the lit one there. */}
          <Link href={tab.href} data-tour={tab.tour} data-near={(tab.id === "MORE" && active === "REPORTS") || undefined} aria-current={active === tab.id ? "page" : undefined}>
            <Icon size={24} aria-hidden="true" /><span>{tab.label}</span>{count > 0 && <span className="pdv2-nav-count">{count}<span className="sr-only"> new</span></span>}
          </Link></li>;
      })}</ul></nav>
      <ModeSwitch mode={mode} onChange={setMode} />
      <MenuDetails className="staff-account" key={path}><summary>Account</summary><div>
        <p><strong>{name ?? "Signed in"}</strong>{schoolName && <span>{schoolName}</span>}</p><Link href="/guardian/settings">Settings</Link><a href="/signout">Sign out</a>
      </div></MenuDetails>
    </aside>
    <div className="pdv2-body" id="parent-content" tabIndex={-1}><div className="staff-page">{children}</div></div>
  </div>;
}
