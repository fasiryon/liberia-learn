// route-policy: auth=session; scope=tenant; authority=student-membership; rationale=server-issued reviewed package bound to the current account, enrolled class, exact retention item and persisted release pins; issuance is not completion-time evidence
import { requireRole } from "@/lib/auth";
import { issueOfflineRetentionPackage } from "@/lib/retention/offlineService";
import { retentionOfflineBody, retentionOfflineFailure, retentionOfflineJson } from "@/lib/retention/offlineHttp";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try { return retentionOfflineJson(await issueOfflineRetentionPackage(await requireRole("STUDENT"), await retentionOfflineBody(request))); }
  catch (error) { return retentionOfflineFailure(error); }
}
