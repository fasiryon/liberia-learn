import type { EscalationPriority } from "@/lib/agents/escalation";
import type { ModerationResult } from "@/lib/agents/moderation";

/**
 * The alert for staff when text was not released. A check that did not run found nothing, so it must not read as
 * a finding about a pupil. The text stays unreleased either way.
 */
export function safetyAlert(result: ModerationResult | null | undefined, finding: string, where: string): { reason: string; priority: EscalationPriority } {
  return result?.limitReached || result?.notChecked
    ? { reason: `${result.limitReached ? "AI limit reached, so the safety check did not run." : "The safety check failed, so the text was not checked."} This is not a safety finding. ${where}.`, priority: "MEDIUM" }
    : { reason: `${finding} ${where}.`, priority: "HIGH" };
}
