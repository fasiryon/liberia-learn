import { requireMoePortalUser } from "@/lib/moeAccess";
import { prisma } from "@/lib/db";
import { isActionGovernanceEnabled } from "@/lib/serverFlags";

export const dynamic = "force-dynamic";

export default async function MoeApprovalReviewPage() {
  await requireMoePortalUser();
  if (!isActionGovernanceEnabled()) {
    return <div className="home"><header className="parent-top"><h1>Actions to approve</h1><p>This page is switched off.</p></header></div>;
  }

  const approvals = await (prisma as any).approvalRequest.findMany({
    where: { approverRole: "MOE_OFFICIAL", actionExecutionId: { not: null } },
    orderBy: { requestedAt: "desc" },
    take: 100,
    select: { id: true, status: true, riskLevel: true, approvalType: true, districtId: true, requestedAt: true, expiresAt: true },
  });

  const words = (value: string) => value.replace(/[_.-]+/g, " ").toLowerCase();
  return <div className="home"><header className="parent-top"><h1>Actions to approve</h1><p>What the automatic checks ask to do. No pupil, parent or school is named here.</p></header><section className="home-panel" aria-label="Actions">{!approvals.length ? <p>Nothing is waiting.</p> : <ul className="home-list">{approvals.map((row: any) => <li key={row.id}><div className="home-row"><span><b>{words(row.approvalType)}</b><small>{row.districtId ? "One district" : "All of Liberia"} · {words(row.riskLevel)} risk · asked {new Date(row.requestedAt).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" })}</small></span><span className="staff-tag">{words(row.status)}</span></div></li>)}</ul>}</section></div>;
}
