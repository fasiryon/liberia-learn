import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { InteractiveButton } from "@/components/ui/InteractiveButton";
import "@/components/student/StudentHome.css";
import "@/components/staff/StaffPages.css";

export const dynamic = "force-dynamic";

/** "SEND_REMINDER" reads "Send reminder". */
const plain = (code: string) => { const words = code.replace(/_/g, " ").toLowerCase(); return words.charAt(0).toUpperCase() + words.slice(1); };

export default async function TeacherApprovalQueuePage() {
  const user = await requireUser();
  if (user.role !== "TEACHER" || !user.schoolId) redirect("/teacher");

  const approvals = await (prisma as any).approvalRequest.findMany({
    where: { schoolId: user.schoolId, approverRole: "TEACHER", status: "PENDING", actionExecutionId: { not: null } },
    orderBy: { requestedAt: "desc" },
    take: 50,
  });

  return (
    <div className="home">
      <header className="home-top"><div><h1>Waiting for your yes</h1><p>Nothing here is done until you approve it.</p></div></header>
      {approvals.length === 0 ? <section className="home-panel"><p>Nothing is waiting for you.</p></section>
        : <ul className="staff-stack">{approvals.map((approval: any) => <li key={approval.id} className="home-panel">
          <h2>{plain(String(approval.approvalType))}</h2>
          <p>Risk: {plain(String(approval.riskLevel))}{approval.expiresAt && ` · Answer before ${new Date(approval.expiresAt).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}`}</p>
          <div className="staff-buttons">
            <form method="post" action={`/api/admin/ops/approvals/${approval.id}/approve`}><InteractiveButton primary type="submit">Approve</InteractiveButton></form>
            <form method="post" action={`/api/admin/ops/approvals/${approval.id}/reject`}><InteractiveButton type="submit">Say no</InteractiveButton></form>
          </div>
        </li>)}</ul>}
    </div>
  );
}
