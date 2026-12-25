import { APPROVALS_HREF, DETECTORS_HREF, MEMORY_HREF, OPTIMIZATION_HREF } from "@/lib/moe/ministryNavigation";
import { isActionGovernanceEnabled, isAutonomousMemoryEnabled, isAutonomousOptimizationEnabled, isDetectorMoeAggregationEnabled, isNationalTrendAnalysisEnabled } from "@/lib/serverFlags";

/** Pages that are switched off, or that this person's account cannot open. They keep their address, but no menu leads to a refusal. */
export function ministryPagesOff(person: { isPlatformAdmin?: boolean }): string[] {
  // These two pages check for a platform administrator themselves (requireMoePortalUser).
  const platform = person.isPlatformAdmin === true;
  return [
    !(platform && isActionGovernanceEnabled()) && APPROVALS_HREF,
    !(platform && (isDetectorMoeAggregationEnabled() || isNationalTrendAnalysisEnabled())) && DETECTORS_HREF,
    !isAutonomousMemoryEnabled() && MEMORY_HREF,
    !isAutonomousOptimizationEnabled() && OPTIMIZATION_HREF,
  ].filter((href): href is string => !!href);
}
