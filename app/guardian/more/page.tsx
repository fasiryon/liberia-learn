import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { parentVisitor } from "@/lib/guardian/parentVisitor";

export const dynamic = "force-dynamic";

const PLACES = [
  ["Reports", "Report cards from the school", "/guardian/report-cards"],
  ["School events", "Meetings, holidays and other dates", "/guardian/events"],
  ["Add another child", "You need the invite link from the school", "/guardian/link"],
  ["Settings", "Phone number and text messages", "/guardian/settings"],
  ["Getting started", "What you can do here", "/guardian/onboarding"],
] as const;

export default async function GuardianMorePage() {
  await parentVisitor();
  return <div className="home"><header className="parent-top"><h1>More</h1></header><section className="home-panel" aria-label="More pages"><ul className="home-list">{PLACES.map(([title, says, href]) =>
    <li key={href}><div className="home-row"><span><b>{title}</b><small>{says}</small></span><InteractiveButton href={href} aria-label={`Open ${title}`}>Open</InteractiveButton></div></li>)}</ul></section></div>;
}
