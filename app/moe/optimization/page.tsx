import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isAutonomousOptimizationEnabled } from "@/lib/serverFlags";
import { getGovernanceOptimizationReport } from "@/lib/autonomous/optimization/governanceReviewReportService";

export const dynamic = "force-dynamic";

export default async function MoeOptimizationPage() {
  const user = await requireUser();
  if (!["MOE_OFFICIAL", "MOE_SUPER_ADMIN", "DISTRICT_ADMIN"].includes(String(user.role)) && !user.isPlatformAdmin) redirect("/");
  if (!isAutonomousOptimizationEnabled()) return <div className="home"><header className="parent-top"><h1>Optimization</h1><p>This page is switched off.</p></header></div>;
  const report = await getGovernanceOptimizationReport({ requester: user, aggregateOnly: true });
  return <div className="home"><header className="parent-top"><h1>Optimization</h1><p>Changes the system suggests. A person decides each one. No pupil is named.</p></header><section className="home-panel" aria-label="Suggested changes">{!report.recommendations.length ? <p>No change is suggested.</p> : <><p className="parent-big">{report.byStatus.PENDING_REVIEW ?? 0} waiting for review</p><ul className="home-list">{report.recommendations.map((item: any) => <li key={item.id}><div className="home-row"><span><b>{item.title}</b><small>{String(item.category).replace(/_/g, " ").toLowerCase()}</small></span>{user.isPlatformAdmin && <Link className="pdv2-action" href={`/admin/ops/optimization/${item.id}`}>Open</Link>}</div></li>)}</ul></>}</section></div>;
}
