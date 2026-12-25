import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import { authOptions } from "@/lib/auth";
import { MORE_PAGES } from "@/lib/moe/ministryNavigation";
import { ministryPagesOff } from "@/lib/moe/ministrySwitches";

export const dynamic = "force-dynamic";

export default async function MinistryMorePage() {
  const user = (await getServerSession(authOptions))?.user as { role?: string; isPlatformAdmin?: boolean } | undefined;
  if (!user?.role) redirect("/moe/login");
  const off = ministryPagesOff(user);
  return <div className="home"><header className="parent-top"><h1>More</h1></header><section className="home-panel" aria-label="More pages"><ul className="home-list">{MORE_PAGES.filter((page) => !off.includes(page.href)).map(({ label, says, href }) =>
    <li key={href}><div className="home-row"><span><b>{label}</b><small>{says}</small></span><InteractiveButton href={href} aria-label={`Open ${label}`}>Open</InteractiveButton></div></li>)}</ul></section></div>;
}
