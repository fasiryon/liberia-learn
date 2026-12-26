/**
 * D-RET reads (spec §2 Surfaces, §3 Authority). Read only: no write, no credit, no state stored. Every state is computed
 * on read by itemView (schedulePolicy) against the school calendar and the server clock.
 *
 * Learner (U3 / Today): only DUE or MISSED items, never before dueOn. MISSED stays visible as late with no retention
 * credit (founder 2026-11-13: missed is "no retention evidence yet", not failure). Whitelisted fields only.
 * Teacher (class view): class.read.learning with NO subject (class teacher or school ADMIN; a subject co-teacher fails
 * closed), decided before any item read. Counts per objective + per-learner drill-down, CALENDAR_MISSING visible.
 */
import type { PrismaClient } from "@prisma/client";
import { loadSchoolCalendar } from "./calendar";
import { isDretEnabled } from "./scheduleItems";
import { canEarnRetention, itemView, type ItemState, type LocalDate, type SchoolCalendar, type StoredItem, type Timeliness } from "./schedulePolicy";
import type { ClassAuthorityDecision } from "@/lib/authz/classAuthority";
import { pendingVerificationItemIds } from "./offlinePending";

type ReadsDb = Pick<PrismaClient, "school" | "academicYear" | "schoolClosure" | "retentionScheduleItem" | "enrollment" | "learningEvent">;
type Viewer = Readonly<{ id: string; role: string; schoolId: string | null | undefined }>;
type Authorize = (user: { id: string; role: string; schoolId: string }, request: { classId: string; fn: "class.read.learning" }) => Promise<ClassAuthorityDecision>;
type Row = {
  id: string; studentId: string; classId: string; contentId: string; taskId: string; objectiveId: string; component: string; required: boolean;
  minDueDate: string; completedAt: Date | null; excusedAt: Date | null; excuseReason: string | null;
  dueOnAtCompletion: string | null; lastGraceDayAtCompletion: string | null; timeliness: Timeliness | null;
  student?: { user?: { name?: string | null } | null } | null;
};

/** Teacher view state: the policy state, or LEFT_CLASS for an open record of a learner no longer enrolled (founder gate-3 R2). */
export type TeacherItemState = ItemState | "LEFT_CLASS";
const STATES: readonly TeacherItemState[] = ["SCHEDULED", "DUE", "DONE", "MISSED", "EXCUSED", "CALENDAR_MISSING", "LEFT_CLASS"];
/** No school calendar at all: every open item is CALENDAR_MISSING (fail closed, never silently due). */
const NO_CALENDAR: SchoolCalendar = Object.freeze({ timezone: "UTC", terms: [], closures: [] });
const iso = (v: Date | null) => (v ? v.toISOString() : null);
const stored = (r: Row): StoredItem => ({
  minDueDate: r.minDueDate, completedAt: iso(r.completedAt), excusedAt: iso(r.excusedAt),
  dueOnAtCompletion: r.dueOnAtCompletion, lastGraceDayAtCompletion: r.lastGraceDayAtCompletion, timeliness: r.timeliness,
});
const byDueThenTask = (a: { dueOn: LocalDate | null; taskId: string }, b: { dueOn: LocalDate | null; taskId: string }) =>
  (a.dueOn ?? "9999-12-31").localeCompare(b.dueOn ?? "9999-12-31") || a.taskId.localeCompare(b.taskId);

export type LearnerRetentionItem = Readonly<{
  id: string; contentId: string; taskId: string; objectiveId: string; component: string; optional: boolean;
  state: "DUE" | "MISSED" | "PENDING_VERIFICATION"; dueOn: LocalDate | null; missedSince: LocalDate | null; late: boolean; earnsRetentionCredit: boolean;
}>;

export async function learnerRetentionItems(
  db: ReadsDb, scope: Readonly<{ schoolId: string; studentId: string }>, now: Date,
  opts: Readonly<{ enabled?: boolean; pendingVerificationIds?: ReadonlySet<string> }> = {},
): Promise<LearnerRetentionItem[]> {
  if (!(opts.enabled ?? isDretEnabled())) return [];
  if (!scope.schoolId || !scope.studentId) return [];
  const pending = opts.pendingVerificationIds ?? await pendingVerificationItemIds(db, scope);
  const calendar = await loadSchoolCalendar(db, scope.schoolId);
  if (!calendar && pending.size === 0) return [];
  const rows = (await db.retentionScheduleItem.findMany({ where: { schoolId: scope.schoolId, studentId: scope.studentId } })) as unknown as Row[];
  // founder gate-3 R2 ("stay as history"): only classes the learner is currently enrolled in; records of a class they left stay as history
  const enrolled = new Set((await db.enrollment.findMany({ where: { studentId: scope.studentId }, select: { classId: true } })).map((e) => e.classId));
  const out: LearnerRetentionItem[] = [];
  for (const r of rows) {
    if (!enrolled.has(r.classId) || r.completedAt || r.excusedAt) continue;
    const v = calendar ? itemView(stored(r), calendar, now) : null;
    const awaiting = pending.has(r.id);
    if (!awaiting && v?.state !== "DUE" && v?.state !== "MISSED") continue;
    out.push({ id: r.id, contentId: r.contentId, taskId: r.taskId, objectiveId: r.objectiveId, component: r.component,
      optional: !r.required || r.component === "EXTENSION", state: awaiting ? "PENDING_VERIFICATION" : v!.state as "DUE" | "MISSED",
      dueOn: v?.dueOn ?? null, missedSince: awaiting ? null : v?.missedSince ?? null,
      late: !awaiting && v?.state === "MISSED", earnsRetentionCredit: !awaiting && Boolean(v && canEarnRetention(v.state)) });
  }
  return out.sort(byDueThenTask);
}

export type TeacherRetentionItem = Readonly<{
  id: string; contentId: string; taskId: string; objectiveId: string; component: string; required: boolean;
  state: TeacherItemState; dueOn: LocalDate | null; lastGraceDay: LocalDate | null; missedSince: LocalDate | null;
  completedOn: LocalDate | null; timeliness: Timeliness | null; excusedAt: string | null; excuseReason: string | null;
}>;
export type TeacherRetentionOverview =
  | Readonly<{ state: "DISABLED" }>
  | Readonly<{ state: "FORBIDDEN" }>
  | Readonly<{
      state: "OK"; classId: string;
      objectives: Array<{ objectiveId: string; counts: Record<TeacherItemState, number>; doneOnTime: number; doneLate: number }>;
      learners: Array<{ studentId: string; name: string | null; items: TeacherRetentionItem[] }>;
    }>;

export async function teacherRetentionOverview(
  db: ReadsDb, viewer: Viewer, classId: string, now: Date,
  opts: Readonly<{ enabled?: boolean; authorize?: Authorize }> = {},
): Promise<TeacherRetentionOverview> {
  if (!(opts.enabled ?? isDretEnabled())) return { state: "DISABLED" };
  if (!viewer.schoolId || !classId) return { state: "FORBIDDEN" };
  const schoolId = viewer.schoolId;
  const authorize: Authorize = opts.authorize
    ?? ((user, request) => import("@/lib/authz/classAuthority").then((m) => m.authorizeClassAccess(user as never, request)));
  const decision = await authorize({ id: viewer.id, role: viewer.role, schoolId }, { classId, fn: "class.read.learning" });
  if (!decision.allowed) return { state: "FORBIDDEN" };

  const calendar = (await loadSchoolCalendar(db, schoolId)) ?? NO_CALENDAR;
  const rows = (await db.retentionScheduleItem.findMany({
    where: { schoolId, classId },
    include: { student: { select: { id: true, user: { select: { name: true } } } } },
  })) as unknown as Row[];

  const enrolledLearners = new Set((await db.enrollment.findMany({ where: { classId }, select: { studentId: true } })).map((e) => e.studentId));
  const objectives = new Map<string, { objectiveId: string; counts: Record<TeacherItemState, number>; doneOnTime: number; doneLate: number }>();
  const learners = new Map<string, { studentId: string; name: string | null; items: TeacherRetentionItem[] }>();
  for (const r of rows) {
    const view = itemView(stored(r), calendar, now);
    const open = view.state !== "DONE" && view.state !== "EXCUSED";
    const v = { ...view, state: (open && !enrolledLearners.has(r.studentId) ? "LEFT_CLASS" : view.state) as TeacherItemState };
    const o = objectives.get(r.objectiveId)
      ?? { objectiveId: r.objectiveId, counts: Object.fromEntries(STATES.map((s) => [s, 0])) as Record<TeacherItemState, number>, doneOnTime: 0, doneLate: 0 };
    o.counts[v.state] += 1;
    if (v.state === "DONE" && r.timeliness === "ON_TIME") o.doneOnTime += 1;
    if (v.state === "DONE" && r.timeliness === "LATE") o.doneLate += 1;
    objectives.set(r.objectiveId, o);
    const l = learners.get(r.studentId) ?? { studentId: r.studentId, name: r.student?.user?.name ?? null, items: [] };
    l.items.push({ id: r.id, contentId: r.contentId, taskId: r.taskId, objectiveId: r.objectiveId, component: r.component,
      required: r.required, state: v.state, dueOn: v.dueOn, lastGraceDay: v.lastGraceDay, missedSince: v.missedSince,
      completedOn: v.completedOn, timeliness: r.timeliness, excusedAt: iso(r.excusedAt), excuseReason: r.excuseReason });
    learners.set(r.studentId, l);
  }
  return {
    state: "OK", classId,
    objectives: [...objectives.values()].sort((a, b) => a.objectiveId.localeCompare(b.objectiveId)),
    learners: [...learners.values()]
      .map((l) => ({ ...l, items: l.items.sort(byDueThenTask) }))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.studentId.localeCompare(b.studentId)),
  };
}
