// route-policy: auth=session; scope=tenant; authority=student-membership; rationale=immutable original response with learner/device/package binding and atomic required audit; uncertain time stays PENDING_VERIFICATION and never grants a new academic claim
import { requireRole } from "@/lib/auth";
import { synchronizeOfflineRetentionSubmission } from "@/lib/retention/offlineService";
import { retentionOfflineBody, retentionOfflineFailure, retentionOfflineJson } from "@/lib/retention/offlineHttp";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try { return retentionOfflineJson(await synchronizeOfflineRetentionSubmission(await requireRole("STUDENT"), await retentionOfflineBody(request))); }
  catch (error) { return retentionOfflineFailure(error); }
}
