// route-policy: auth=session; scope=tenant; authority=student-membership; rationale=only the freshly rechecked learner's durable receipts; pending verification remains visible after successful transport acknowledgement
import { requireRole } from "@/lib/auth";
import { ownOfflineRetentionReceipts } from "@/lib/retention/offlineService";
import { retentionOfflineFailure, retentionOfflineJson } from "@/lib/retention/offlineHttp";
export const dynamic = "force-dynamic";
export async function GET() {
  try { const user = await requireRole("STUDENT"); return retentionOfflineJson({ scope: { userId: user.id, schoolId: user.schoolId }, receipts: await ownOfflineRetentionReceipts(user) }); }
  catch (error) { return retentionOfflineFailure(error); }
}
