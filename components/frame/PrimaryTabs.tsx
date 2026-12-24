import Link from "next/link";
import { Ellipsis, type LucideIcon } from "lucide-react";
import { MenuDetails } from "./MenuDetails";
import { ReserveBottomBar } from "@/components/learner-experience/ReserveBottomBar";

export type FrameTab = { id: string; label: string; href: string; icon: LucideIcon; tour?: string; count?: number };

/**
 * The approved tab bar for pupils and staff: a rail on wider screens, a bottom bar on phones,
 * where the tabs named in `more` sit under "More".
 */
export function PrimaryTabs({ label, tabs, more, active, path }: { label: string; tabs: readonly FrameTab[]; more: readonly string[]; active: string | null; path: string }) {
  const link = ({ id, label: name, href, icon: Icon, tour, count }: FrameTab, anchored = false) => <Link href={href} data-tour={anchored ? tour : undefined} aria-current={active === id ? "page" : undefined}>
    <Icon size={24} aria-hidden="true" /><span>{name}</span>{count ? <span className="pdv2-nav-count">{count}<span className="sr-only"> new</span></span> : null}
  </Link>;
  const hidden = tabs.filter((tab) => more.includes(tab.id));
  return <>
    <ReserveBottomBar height="calc(5rem + env(safe-area-inset-bottom, 0px))" query="(max-width: 767px)" />
    <nav aria-label={label} className="pdv2-nav"><ul>
      {tabs.map((tab) => <li key={tab.id} className={more.includes(tab.id) ? "pdv2-nav-wide" : undefined}>{link(tab, true)}</li>)}
      {/* A new page starts with the list closed. */}
      <li className="pdv2-nav-more"><MenuDetails key={path}><summary data-active={hidden.some((tab) => tab.id === active) || undefined}><Ellipsis size={24} aria-hidden="true" /><span>More</span></summary>
        <ul>{hidden.map((tab) => <li key={tab.id}>{link(tab)}</li>)}</ul>
      </MenuDetails></li>
    </ul></nav>
  </>;
}
