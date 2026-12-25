"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, ChartColumn, ClipboardCheck, Ellipsis, House, School } from "lucide-react";
import { MenuDetails } from "@/components/frame/MenuDetails";
import { ModeSwitch } from "@/components/frame/ModeSwitch";
import { LegalFooter } from "@/components/LegalFooter";
import { ReserveBottomBar } from "@/components/learner-experience/ReserveBottomBar";
import { activeMinistryTab, hasMinistryMenu, MINISTRY_TABS, type MinistryTabId } from "@/lib/moe/ministryNavigation";
import { themeStyle, type StudentMode } from "@/lib/student/schoolTheme";
import "@/components/student/StudentTheme.css";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffShell.css";
import "@/components/staff/TeacherHome.css";
import "@/components/staff/AdminHome.css";
import "@/components/parent/Parent.css";
import "./Ministry.css";

const ICONS: Record<MinistryTabId, typeof House> = { HOME: House, SCHOOLS: School, CURRICULUM: BookOpen, APPROVALS: ClipboardCheck, REPORTS: ChartColumn, MORE: Ellipsis };
type Props = { name: string | null; email: string | null; initialMode?: StudentMode; off?: readonly string[]; children: ReactNode };

/** The staff design for the Ministry, always in LiberiaLearn's own colours: these pages belong to no school. `off` names switched-off pages. */
export function MinistryShell({ name, email, initialMode = "light", off = [], children }: Props) {
  const [mode, setMode] = useState<StudentMode>(initialMode);
  const path = usePathname() ?? "";
  if (!hasMinistryMenu(path)) return <>{children}</>;
  const active = activeMinistryTab(path), pages = MINISTRY_TABS.find((tab) => tab.id === active)?.pages?.filter((page) => !off.includes(page.href)) ?? [];
  return <div className="pdv2 pdv2-shell staff-shell parent-shell ministry-shell" data-mode={mode} style={themeStyle(null) as CSSProperties}>
    <a className="pdv2-skip" href="#ministry-content">Skip to the page</a>
    <aside className="pdv2-rail">
      <Link className="pdv2-brand" href="/moe/dashboard"><span aria-hidden="true" />LiberiaLearn</Link>
      <ReserveBottomBar height="calc(5rem + env(safe-area-inset-bottom, 0px))" query="(max-width: 767px)" />
      <nav className="pdv2-nav" aria-label="Ministry"><ul>{MINISTRY_TABS.map((tab) => {
        const Icon = ICONS[tab.id];
        return <li key={tab.id} className={tab.id === "REPORTS" ? "pdv2-nav-wide" : undefined}>
          {/* On a phone Reports is inside More, so More is the lit one there. */}
          <Link href={tab.href} data-tour={tab.tour} data-near={(tab.id === "MORE" && active === "REPORTS") || undefined} aria-current={active === tab.id ? "page" : undefined}><Icon size={24} aria-hidden="true" /><span>{tab.label}</span></Link></li>;
      })}</ul></nav>
      <ModeSwitch mode={mode} onChange={setMode} />
      <MenuDetails className="staff-account" key={path}><summary>Account</summary><div>
        <p><strong>{name ?? "Signed in"}</strong>{email && <span>{email}</span>}</p><a href="/signout">Sign out</a>
      </div></MenuDetails>
    </aside>
    <div className="pdv2-body" id="ministry-content" tabIndex={-1}>
      {pages.length > 1 && <nav className="staff-links" aria-label={`${MINISTRY_TABS.find((tab) => tab.id === active)!.label} pages`}><ul>{pages.map((page) => <li key={page.href}><Link href={page.href} aria-current={path === page.href ? "page" : undefined}>{page.label}</Link></li>)}</ul></nav>}
      <div className="staff-page">{children}</div><LegalFooter variant="portal" />
    </div>
  </div>;
}
