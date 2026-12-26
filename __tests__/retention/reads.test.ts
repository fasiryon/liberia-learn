/**
 * D-RET learner + teacher reads (spec §2 Surfaces, §3 Authority; T1-D-RET-SPEC-20261113.md).
 *
 * Learner (U3 / Today): only items DUE today or earlier; never before dueOn (day 6 absent, day 7 present; a closure on
 * day 7 moves it to the next school day). MISSED items stay visible as late, earning no retention credit (founder
 * 2026-11-13: missed is not failure). DONE / EXCUSED / SCHEDULED / CALENDAR_MISSING are not on the learner surface.
 * EXTENSION is optional, never required. Whitelisted output: no excuse facts, package hash or anchor internals.
 * Scoped by schoolId + studentId. DRET_ENABLED off -> nothing, no reads.
 *
 * Teacher (class view): class.read.learning on the class with NO subject (class teacher or school ADMIN; a subject
 * co-teacher fails closed) decided BEFORE any item read. Per objective counts of all six states plus on-time / late
 * among DONE, and a per-learner drill-down with frozen timeliness and the excuse reason. No calendar -> every open item
 * is CALENDAR_MISSING (visible, fail closed). Scoped by the viewer's school + classId. Read only.
 */
import { describe, expect, it, vi } from "vitest";
import { learnerRetentionItems, teacherRetentionOverview } from "@/lib/retention/reads";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const at = (iso: string) => new Date(`${iso}T10:00:00Z`); // 10:00 Monrovia (UTC+0)

let seq = 0;
function item(over: Record<string, unknown> = {}) {
  seq += 1;
  return {
    id: `item-${seq}`, schoolId: "school-1", studentId: "stu-1", classId: "class-1", scheduledWorkId: "sw-1",
    contentId: "content-1", packageId: "pkg", packageVersion: "2.0.0", packageHash: "h".repeat(64),
    taskId: `task-${seq}`, objectiveId: "obj-A", component: "RETENTION_REVIEW", required: true,
    policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7, anchorAt: at("2026-11-09"),
    minDueDate: "2026-11-16", completedEvidenceId: null, completedAt: null, excusedAt: null, excusedById: null,
    excuseReason: null, createdAt: at("2026-11-09"), firstDueOn: "2026-11-16", dueOnAtCompletion: null,
    lastGraceDayAtCompletion: null, timeliness: null,
    student: { id: "stu-1", user: { name: "Learner One" } },
    ...over,
  };
}

function fakeDb(items: unknown[], cal: { closures?: string[]; year?: unknown; leftClass?: boolean } = {}) {
  return {
    learningEvent: { findMany: vi.fn(async () => []) },
    school: { findUnique: vi.fn(async () => ({ timezone: "Africa/Monrovia" })) },
    academicYear: { findFirst: vi.fn(async () => ("year" in cal ? cal.year : { terms: [{ startDate: d("2026-09-07"), endDate: d("2026-12-18") }] })) },
    schoolClosure: { findMany: vi.fn(async () => (cal.closures ?? []).map((date) => ({ date }))) },
    retentionScheduleItem: { findMany: vi.fn(async () => items) },
    // founder gate-3 R2: the learner is enrolled in the item's class unless a test says otherwise
    enrollment: { findMany: vi.fn(async ({ where }: { where: { studentId?: string; classId?: string } }) =>
      (cal.leftClass ? [] : where.classId ? [{ studentId: "stu-1" }] : [{ classId: "class-1" }])) },
  };
}
const learner = { schoolId: "school-1", studentId: "stu-1" };

describe("learnerRetentionItems", () => {
  it("pending verification is distinct from derived missed/late and never grants credit", async () => {
    const row = item();
    const db = fakeDb([row]);
    const result = await learnerRetentionItems(db as never, learner, at("2026-11-30"),
      { enabled: true, pendingVerificationIds: new Set([row.id]) });
    expect(result[0]).toMatchObject({ state: "PENDING_VERIFICATION", late: false, earnsRetentionCredit: false, missedSince: null });
  });
  it("is empty and reads nothing when DRET is disabled", async () => {
    const db = fakeDb([item()]);
    expect(await learnerRetentionItems(db as never, learner, at("2026-11-16"), { enabled: false })).toEqual([]);
    expect(db.retentionScheduleItem.findMany).not.toHaveBeenCalled();
  });

  it("day 6: the item is absent; day 7 (a school day): it is present and DUE with retention credit", async () => {
    const it7 = item();
    expect(await learnerRetentionItems(fakeDb([it7]) as never, learner, at("2026-11-15"), { enabled: true })).toEqual([]);
    const day7 = await learnerRetentionItems(fakeDb([it7]) as never, learner, at("2026-11-16"), { enabled: true });
    expect(day7).toHaveLength(1);
    expect(day7[0]).toMatchObject({ id: it7.id, state: "DUE", dueOn: "2026-11-16", earnsRetentionCredit: true, late: false });
  });

  it("day 7 is a closure: absent on day 7, present on the next school day", async () => {
    const it7 = item();
    const closed = { closures: ["2026-11-16"] };
    expect(await learnerRetentionItems(fakeDb([it7], closed) as never, learner, at("2026-11-16"), { enabled: true })).toEqual([]);
    const next = await learnerRetentionItems(fakeDb([it7], closed) as never, learner, at("2026-11-17"), { enabled: true });
    expect(next.map((x) => [x.id, x.dueOn])).toEqual([[it7.id, "2026-11-17"]]);
  });

  it("keeps MISSED items visible as late with no retention credit; hides DONE, EXCUSED and CALENDAR_MISSING", async () => {
    const missed = item({ minDueDate: "2026-11-02" });
    const done = item({ minDueDate: "2026-11-02", completedAt: at("2026-11-03"), completedEvidenceId: "ev-1",
      dueOnAtCompletion: "2026-11-02", lastGraceDayAtCompletion: "2026-11-05", timeliness: "ON_TIME" });
    const excused = item({ minDueDate: "2026-11-02", excusedAt: at("2026-11-04"), excusedById: "t-1", excuseReason: "ill" });
    const out = await learnerRetentionItems(fakeDb([missed, done, excused]) as never, learner, at("2026-11-16"), { enabled: true });
    const stale = await learnerRetentionItems(fakeDb([done, excused]) as never, learner, at("2026-11-16"),
      { enabled: true, pendingVerificationIds: new Set([done.id, excused.id]) });
    expect(stale).toEqual([]);
    expect(out.map((x) => x.id)).toEqual([missed.id]);
    expect(out[0]).toMatchObject({ state: "MISSED", late: true, earnsRetentionCredit: false, missedSince: "2026-11-06" });

    const noYear = await learnerRetentionItems(fakeDb([item()], { year: null }) as never, learner, at("2026-11-16"), { enabled: true });
    expect(noYear).toEqual([]);
  });

  it("marks EXTENSION items optional, never required", async () => {
    const ext = item({ component: "EXTENSION", required: false });
    const out = await learnerRetentionItems(fakeDb([ext]) as never, learner, at("2026-11-16"), { enabled: true });
    expect(out[0]).toMatchObject({ component: "EXTENSION", optional: true });
  });

  it("is scoped to the learner's school and student, and returns only whitelisted fields", async () => {
    const db = fakeDb([item({ excuseReason: "should never leak", excusedById: "t-9" })]);
    const out = await learnerRetentionItems(db as never, learner, at("2026-11-16"), { enabled: true });
    expect(db.retentionScheduleItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { schoolId: "school-1", studentId: "stu-1" } }));
    expect(Object.keys(out[0]).sort()).toEqual(
      ["component", "contentId", "dueOn", "earnsRetentionCredit", "id", "late", "missedSince", "objectiveId", "optional", "state", "taskId"]);
  });

  it("orders by due day, then task", async () => {
    const later = item({ minDueDate: "2026-11-16", taskId: "t-b" });
    const earlier = item({ minDueDate: "2026-11-02", taskId: "t-z" });
    const same = item({ minDueDate: "2026-11-16", taskId: "t-a" });
    const out = await learnerRetentionItems(fakeDb([later, earlier, same]) as never, learner, at("2026-11-16"), { enabled: true });
    expect(out.map((x) => x.taskId)).toEqual(["t-z", "t-a", "t-b"]);
  });
});

describe("teacherRetentionOverview", () => {
  const teacher = { id: "t-1", role: "TEACHER", schoolId: "school-1" };
  const allow = vi.fn(async () => ({ allowed: true as const, basis: "CLASS_TEACHER" as const }));

  it("is DISABLED and reads nothing when DRET is off", async () => {
    const db = fakeDb([item()]);
    const authorize = vi.fn(allow);
    expect(await teacherRetentionOverview(db as never, teacher, "class-1", at("2026-11-16"), { enabled: false, authorize }))
      .toEqual({ state: "DISABLED" });
    expect(authorize).not.toHaveBeenCalled();
    expect(db.retentionScheduleItem.findMany).not.toHaveBeenCalled();
  });

  it("asks class.read.learning with no subject, and refuses before any item read", async () => {
    const db = fakeDb([item()]);
    const authorize = vi.fn(async () => ({ allowed: false as const, reason: "subject_required" as const }));
    expect(await teacherRetentionOverview(db as never, teacher, "class-1", at("2026-11-16"), { enabled: true, authorize }))
      .toEqual({ state: "FORBIDDEN" });
    expect(authorize).toHaveBeenCalledWith(teacher, { classId: "class-1", fn: "class.read.learning" });
    expect(db.retentionScheduleItem.findMany).not.toHaveBeenCalled();
    expect(db.school.findUnique).not.toHaveBeenCalled();
  });

  it("counts every state per objective, splits DONE into on-time and late, and drills down per learner", async () => {
    const items = [
      item({ objectiveId: "obj-A" }),                                   // DUE
      item({ objectiveId: "obj-A", minDueDate: "2026-11-20" }),         // SCHEDULED
      item({ objectiveId: "obj-A", minDueDate: "2026-11-02" }),         // MISSED
      item({ objectiveId: "obj-A", minDueDate: "2026-11-02", completedAt: at("2026-11-03"), completedEvidenceId: "e1",
        dueOnAtCompletion: "2026-11-02", lastGraceDayAtCompletion: "2026-11-05", timeliness: "ON_TIME" }),
      item({ objectiveId: "obj-B", minDueDate: "2026-11-02", completedAt: at("2026-11-12"), completedEvidenceId: "e2",
        dueOnAtCompletion: "2026-11-02", lastGraceDayAtCompletion: "2026-11-05", timeliness: "LATE",
        studentId: "stu-2", student: { id: "stu-2", user: { name: "Learner Two" } } }),
      item({ objectiveId: "obj-B", excusedAt: at("2026-11-10"), excusedById: "t-1", excuseReason: "travelled",
        studentId: "stu-2", student: { id: "stu-2", user: { name: "Learner Two" } } }),
    ];
    const db = fakeDb(items);
    const out = await teacherRetentionOverview(db as never, teacher, "class-1", at("2026-11-16"), { enabled: true, authorize: allow });
    expect(db.retentionScheduleItem.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { schoolId: "school-1", classId: "class-1" } }));
    if (out.state !== "OK") throw new Error(out.state);
    expect(out.objectives).toEqual([
      { objectiveId: "obj-A", counts: { SCHEDULED: 1, DUE: 1, DONE: 1, MISSED: 1, EXCUSED: 0, CALENDAR_MISSING: 0, LEFT_CLASS: 0 }, doneOnTime: 1, doneLate: 0 },
      { objectiveId: "obj-B", counts: { SCHEDULED: 0, DUE: 0, DONE: 1, MISSED: 0, EXCUSED: 1, CALENDAR_MISSING: 0, LEFT_CLASS: 0 }, doneOnTime: 0, doneLate: 1 },
    ]);
    expect(out.learners.map((l) => [l.studentId, l.name, l.items.length])).toEqual([["stu-1", "Learner One", 4], ["stu-2", "Learner Two", 2]]);
    const two = out.learners[1].items;
    expect(two.find((x) => x.state === "DONE")).toMatchObject({ timeliness: "LATE", missedSince: "2026-11-06", completedOn: "2026-11-12" });
    expect(two.find((x) => x.state === "EXCUSED")).toMatchObject({ excuseReason: "travelled" });
  });

  it("with no active academic year every open item is CALENDAR_MISSING (visible to the teacher)", async () => {
    const out = await teacherRetentionOverview(fakeDb([item(), item()], { year: null }) as never, teacher, "class-1", at("2026-11-16"), { enabled: true, authorize: allow });
    if (out.state !== "OK") throw new Error(out.state);
    expect(out.objectives[0].counts.CALENDAR_MISSING).toBe(2);
  });

  it("refuses a viewer with no school before authorizing or reading", async () => {
    const db = fakeDb([item()]);
    const authorize = vi.fn(allow);
    expect(await teacherRetentionOverview(db as never, { ...teacher, schoolId: null }, "class-1", at("2026-11-16"), { enabled: true, authorize }))
      .toEqual({ state: "FORBIDDEN" });
    expect(db.retentionScheduleItem.findMany).not.toHaveBeenCalled();
  });

describe("founder gate-3 R2: a learner who left the class (records stay as history)", () => {
  it("the learner's list omits the class they left", async () => {
    const db = fakeDb([item({ minDueDate: "2026-11-16" })], { leftClass: true });
    expect(await learnerRetentionItems(db as never, learner, at("2026-11-17"), { enabled: true })).toEqual([]);
  });
  it("the teacher sees open records of a departed learner as LEFT_CLASS; done ones keep their state", async () => {
    const db = fakeDb([item({ minDueDate: "2026-11-16" }), item({ minDueDate: "2026-11-16", completedAt: at("2026-11-16"), completedEvidenceId: "ev",
      dueOnAtCompletion: "2026-11-16", lastGraceDayAtCompletion: "2026-11-19", timeliness: "ON_TIME" })], { leftClass: true });
    const v = await teacherRetentionOverview(db as never, { id: "t-1", role: "TEACHER", schoolId: "school-1" }, "class-1", at("2026-11-17"),
      { enabled: true, authorize: async () => ({ allowed: true, basis: "CLASS_TEACHER" }) as never });
    if (v.state !== "OK") throw new Error("expected OK");
    expect(v.learners[0].items.map((i) => i.state).sort()).toEqual(["DONE", "LEFT_CLASS"]);
    expect(v.objectives[0].counts).toMatchObject({ LEFT_CLASS: 1, DONE: 1, DUE: 0, MISSED: 0 });
  });
});
});
