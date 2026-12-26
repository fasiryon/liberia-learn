import { notFound, redirect } from "next/navigation";
import { unstable_noStore as noStore } from "next/cache";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { teacherRetentionOverview, type TeacherItemState } from "@/lib/retention/reads";
import { ExcuseForm } from "./ExcuseForm";
import { pendingOfflineRetentionForClass } from "@/lib/retention/offlineService";
import { RETENTION_OFFLINE_COPY } from "@/lib/retention/offlineCopy";

// D-RET class view (spec §2 Teacher). The tested read decides authority (class teacher or school ADMIN; no subject)
// before any item is read. Excusing (with a reason) is the only action. DRET_ENABLED off -> 404.
export const dynamic = "force-dynamic";
export const metadata = { title: "Reviews | LiberiaLearn", robots: { index: false, follow: false } };

const LABEL: Record<TeacherItemState, string> = { SCHEDULED: "Scheduled", DUE: "Due", DONE: "Done", MISSED: "Late",
  EXCUSED: "Excused", CALENDAR_MISSING: "No school calendar", LEFT_CLASS: "Left the class" };
const ORDER: readonly TeacherItemState[] = ["SCHEDULED", "DUE", "DONE", "MISSED", "EXCUSED", "CALENDAR_MISSING", "LEFT_CLASS"];
// A record of a learner who left the class is history (founder gate-3 R2): it is not excused or changed from here.
const EXCUSABLE = new Set<TeacherItemState>(["SCHEDULED", "DUE", "MISSED", "CALENDAR_MISSING"]);

export default async function ClassRetentionPage({ params }: { params: { id: string } }) {
  noStore();
  const user = await requireRole("TEACHER", "ADMIN").catch(() => null);
  if (!user) redirect("/login");
  const overview = await teacherRetentionOverview(prisma, { id: user.id, role: user.role, schoolId: user.schoolId ?? null }, params.id, new Date());
  if (overview.state === "DISABLED") notFound();
  if (overview.state === "FORBIDDEN") redirect("/teacher");
  const pending = await pendingOfflineRetentionForClass(user, params.id);
  const pendingIds = new Set(pending.map(p => p.receipt.retentionItemId));
  const waiting = overview.learners.flatMap(l => l.items).filter(i => pendingIds.has(i.id) && i.state !== "DONE" && i.state !== "EXCUSED");
  const presentedCount = (objectiveId: string, state: ItemState, count: number) => count - waiting.filter(i => i.objectiveId === objectiveId && i.state === state).length;
  return <main id="main-content" className="pdv2-page" data-retention-class={overview.classId}>
    <h1>Reviews for this class</h1>
    <p>Reviews come back 7 or more days after a lesson, on a school day. &quot;Late&quot; means no retention evidence yet, not failure.</p>
    {pending.length > 0 && <section aria-label="Pending verification" role="status" aria-live="polite" data-retention-pending-verification="">
      <h2>{RETENTION_OFFLINE_COPY.pending}</h2>
      <p>These submissions have been received and their completion times await verification. They are not classified as late from connectivity delay.</p>
      <ul>{pending.map(p => <li key={p.receipt.receiptId} data-pending-retention-item={p.receipt.retentionItemId}>
        {overview.learners.find(l => l.studentId === p.studentId)?.name ?? "Learner"} · {RETENTION_OFFLINE_COPY.pending}
      </li>)}</ul>
    </section>}
    {overview.objectives.length === 0 ? <p data-retention-empty="">No reviews are scheduled for this class yet.</p> : <>
      <h2>By objective</h2>
      <table data-retention-objectives="">
        <thead><tr><th scope="col">Objective</th>{ORDER.map((s) => <th scope="col" key={s}>{LABEL[s]}</th>)}<th scope="col">Pending verification</th><th scope="col">Done on time</th><th scope="col">Done late</th></tr></thead>
        <tbody>{overview.objectives.map((o) => <tr key={o.objectiveId} data-objective={o.objectiveId}>
          <th scope="row">{o.objectiveId}</th>{ORDER.map((s) => <td key={s} data-count={s}>{presentedCount(o.objectiveId, s, o.counts[s])}</td>)}<td>{waiting.filter(i => i.objectiveId === o.objectiveId).length}</td><td>{o.doneOnTime}</td><td>{o.doneLate}</td>
        </tr>)}</tbody>
      </table>
      <h2>By learner</h2>
      {overview.learners.map((l) => <section key={l.studentId} data-retention-learner={l.studentId}>
        <h3>{l.name ?? "Learner"}</h3>
        <ul>{l.items.map((i) => <li key={i.id} data-retention-item={i.id} data-state={pendingIds.has(i.id) && i.state !== "DONE" && i.state !== "EXCUSED" ? "PENDING_VERIFICATION" : i.state}>
          <span>{i.objectiveId}</span> · <strong>{pendingIds.has(i.id) && i.state !== "DONE" && i.state !== "EXCUSED" ? RETENTION_OFFLINE_COPY.pending : LABEL[i.state]}</strong>
          {i.dueOn && <> · due {i.dueOn}</>}
          {i.state === "DONE" && i.completedOn && <> · done {i.completedOn}{i.timeliness === "LATE" ? " (late)" : ""}</>}
          {i.state === "EXCUSED" && i.excuseReason && <> · excused: {i.excuseReason}</>}
          {!i.required && <> · optional</>}
          {EXCUSABLE.has(i.state) && <> <ExcuseForm itemId={i.id} /></>}
        </li>)}</ul>
      </section>)}
    </>}
  </main>;
}
