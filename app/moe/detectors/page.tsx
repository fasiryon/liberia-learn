import { requireMoePortalUser } from "@/lib/moeAccess";
import { isDetectorMoeAggregationEnabled, isNationalTrendAnalysisEnabled } from "@/lib/serverFlags";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function MoeDetectorSignalsPage() {
  await requireMoePortalUser();

  if (!isDetectorMoeAggregationEnabled() && !isNationalTrendAnalysisEnabled()) {
    return <div className="home"><header className="parent-top"><h1>Detectors</h1><p>This page is switched off.</p></header></div>;
  }

  const rows = await (prisma as any).agentDecision.groupBy({
    by: ["decisionType", "status", "riskLevel"],
    where: {
      decisionType: { in: ["detector.recommendation.moe-governance", "detector.recommendation.national-trend"] },
    },
    _count: { _all: true },
    _avg: { confidence: true },
  });

  const words = (value: string) => value.replace("detector.recommendation.", "").replace(/[_.-]+/g, " ").toLowerCase();
  return <div className="home"><header className="parent-top"><h1>Detectors</h1><p>What the automatic checks found, as totals. No pupil is named.</p></header><section className="home-panel" aria-label="Findings">{!rows.length ? <p>The automatic checks have found nothing yet.</p> : <ul className="home-list">{rows.map((row: any) => <li key={`${row.decisionType}:${row.status}:${row.riskLevel}`}><div className="home-row"><span><b>{words(row.decisionType)}</b><small>{words(row.status)} · {words(row.riskLevel)} risk · {row._avg.confidence == null ? "how sure is not known" : `${Math.round(Number(row._avg.confidence) * 100)}% sure`}</small></span><strong className="home-state">{row._count._all}</strong></div></li>)}</ul>}</section></div>;
}
