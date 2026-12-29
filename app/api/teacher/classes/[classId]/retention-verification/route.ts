// route-policy: auth=session; scope=tenant; authority=class-authority; rationale=fresh account and shared transaction class.read.learning authority restrict the pending-verification read projection; no verification or exception write is exposed
import { requireRole } from "@/lib/auth";
import { pendingOfflineRetentionForClass } from "@/lib/retention/offlineService";
import { retentionOfflineFailure, retentionOfflineJson } from "@/lib/retention/offlineHttp";
export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ classId: string }> }) {
  try { return retentionOfflineJson({ pending: await pendingOfflineRetentionForClass(await requireRole("TEACHER", "ADMIN"), (await params).classId) }); }
  catch (error) { return retentionOfflineFailure(error); }
}
