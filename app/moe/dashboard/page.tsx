import { getServerSession } from "next-auth";
import { MinistryHome } from "@/components/ministry/MinistryHome";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { APPROVALS_HREF } from "@/lib/moe/ministryNavigation";
import { ministryPagesOff } from "@/lib/moe/ministrySwitches";

export const dynamic = "force-dynamic";

/** Ministry Home. The figures come from the Ministry routes, which check who is asking. */
export default async function MoeDashboardPage() {
  const session = await getServerSession(authOptions);
  const user = session?.user as { name?: string | null; isPlatformAdmin?: boolean } | undefined;
  const approvals = user && !ministryPagesOff(user).includes(APPROVALS_HREF);
  // Undefined: this person has no such page. Null: it could not be counted.
  const toApprove = approvals ? await prisma.approvalRequest.count({ where: { approverRole: "MOE_OFFICIAL", actionExecutionId: { not: null }, status: "pending" } }).catch(() => null) : undefined;
  return <MinistryHome name={user?.name ?? null} toApprove={toApprove} now={new Date().toISOString()} />;
}
