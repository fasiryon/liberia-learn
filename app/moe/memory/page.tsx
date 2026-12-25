import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { retrieveOperationalMemory } from "@/lib/autonomous/memory/memoryRetrievalService";

export const dynamic = "force-dynamic";

export default async function MoeMemoryPage() {
  const user = await requireUser();
  if (!user.isPlatformAdmin && !["MOE_OFFICIAL", "MOE_SUPER_ADMIN", "DISTRICT_ADMIN"].includes(String(user.role))) redirect("/");
  const memory = await retrieveOperationalMemory({
    requester: user,
    aggregateOnly: true,
    memoryTypes: ["DISTRICT_PATTERN", "NATIONAL_PATTERN"],
    limit: 100,
  });
  const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
  return <div className="home"><header className="parent-top"><h1>Patterns</h1><p>What keeps coming back, by district or for the country. No pupil is named.</p></header><section className="home-panel" aria-label="Patterns">{!memory.length ? <p>No pattern has been recorded yet.</p> : <ul className="home-list">{memory.map((item: any) => <li key={item.id}><div className="home-row"><span><b>{item.summary}</b><small>{words(String(item.memoryType))}{item.confidence == null ? "" : ` · ${Math.round(Number(item.confidence) * 100)}% sure`}</small></span></div></li>)}</ul>}</section></div>;
}
