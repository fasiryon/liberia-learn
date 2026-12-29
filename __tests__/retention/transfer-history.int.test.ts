/**
 * Founder gate-3 R2 finding 3, decision 2026-11-16 "Stay as history": when a learner leaves a class (enrolment ends) or
 * moves school, their D-RET records stay attributed to the original class and school, unchanged. Nothing re-attributes
 * them: the claim, the targeted review and the learner's list consider only classes the learner is CURRENTLY enrolled
 * in (and the claim/reads are already scoped to the learner's current school); the old class teacher sees the records
 * marked LEFT_CLASS, not DUE/MISSED. Native PostgreSQL, pool-1, real library code.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_DRET_DB_TEST === "1" && ["postgres:", "postgresql:"].includes(url.protocol) &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && /(?:dret|test)/i.test(url.pathname) &&
    url.searchParams.get("connection_limit") === "1";
} catch { /* No disposable PostgreSQL target. */ }
if (process.env.LL_DRET_DB_TEST === "1" && !admitted) throw new Error("D-RET native requires disposable loopback PostgreSQL with connection_limit=1");

describe.skipIf(!admitted)("D-RET learner leaves a class: records stay as history (native)", () => {
  let db: PrismaClient;
  const p = `th-${Date.now().toString(36)}`;
  const school = `${p}-s`, teacher = `${p}-t`, user = `${p}-u`, student = `${p}-st`, clsOld = `${p}-c-old`, clsNew = `${p}-c-new`;
  const workOld = `${p}-w-old`, workNew = `${p}-w-new`, content = `${p}-content`;
  const DUE_AT = new Date("2026-11-17T10:00:00Z");
  let claim: typeof import("@/lib/retention/completionClaim").claimRetentionItem;
  let reads: typeof import("@/lib/retention/reads");
  let target: typeof import("@/lib/retention/reviewTarget").resolveRetentionReviewTarget;

  const item = (id: string, cls: string, work: string, task: string) => db.retentionScheduleItem.create({ data: {
    id, schoolId: school, studentId: student, classId: cls, scheduledWorkId: work, contentId: content, packageId: "pkg", packageVersion: "2.0.0",
    packageHash: "c".repeat(64), taskId: task, objectiveId: "obj-shared", component: "RETENTION_REVIEW", required: true,
    policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7, anchorAt: new Date("2026-11-09T10:00:00Z"), minDueDate: "2026-11-16", firstDueOn: "2026-11-16" } });

  beforeAll(async () => {
    ({ prisma: db } = await import("@/lib/db") as unknown as { prisma: PrismaClient });
    ({ claimRetentionItem: claim } = await import("@/lib/retention/completionClaim"));
    reads = await import("@/lib/retention/reads");
    ({ resolveRetentionReviewTarget: target } = await import("@/lib/retention/reviewTarget"));
    await db.school.create({ data: { id: school, name: school, timezone: "Africa/Monrovia" } });
    await db.user.createMany({ data: [{ id: teacher, email: `${teacher}@synthetic.invalid`, role: "TEACHER", schoolId: school },
      { id: user, email: `${user}@synthetic.invalid`, role: "STUDENT", schoolId: school }] });
    await db.student.create({ data: { id: student, userId: user, currentGrade: 4 } });
    await db.class.createMany({ data: [{ id: clsOld, schoolId: school, name: "old", subject: "MATH", teacherId: teacher },
      { id: clsNew, schoolId: school, name: "new", subject: "MATH", teacherId: teacher }] });
    await db.enrollment.createMany({ data: [{ id: `${p}-e-old`, studentId: student, classId: clsOld }, { id: `${p}-e-new`, studentId: student, classId: clsNew }] });
    await db.curriculumContent.create({ data: { contentId: content, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", payload: {}, hash: null } });
    await db.scheduledWork.createMany({ data: [{ id: workOld, contentId: content, classId: clsOld, scheduledDate: new Date("2026-11-09T00:00:00Z"), createdById: teacher },
      { id: workNew, contentId: content, classId: clsNew, scheduledDate: new Date("2026-11-09T00:00:00Z"), createdById: teacher }] });
    const year = await db.academicYear.create({ data: { schoolId: school, yearLabel: `${p}-y`, startDate: new Date("2026-09-07T00:00:00Z"), endDate: new Date("2027-07-02T00:00:00Z"), isActive: true } });
    await db.term.create({ data: { academicYearId: year.id, name: "T1", startDate: new Date("2026-09-07T00:00:00Z"), endDate: new Date("2026-12-18T00:00:00Z") } });
    await item(`${p}-i-old`, clsOld, workOld, "task-a-old"); // sorts FIRST (taskId), so only enrolment can make the claim skip it
    await item(`${p}-i-new`, clsNew, workNew, "task-new");
    await db.enrollment.delete({ where: { id: `${p}-e-old` } }); // the learner leaves the old class
  }, 60_000);
  afterAll(async () => { await db?.$disconnect(); });

  it("the old class's record is unchanged (history) and can no longer be claimed; the claim goes to the current class's record", async () => {
    await db.learningEvent.create({ data: { id: `${p}-ev`, eventType: "t1.fixture.evidence", schoolId: school, studentId: student } });
    const r = await db.$transaction((tx) => claim(tx as never, { schoolId: school, studentId: student, objectiveId: "obj-shared", evidenceId: `${p}-ev`, occurredAt: DUE_AT }, DUE_AT));
    expect(r).toMatchObject({ claimed: true, itemId: `${p}-i-new` });
    expect(await db.retentionScheduleItem.findUniqueOrThrow({ where: { id: `${p}-i-old` } })).toMatchObject({ classId: clsOld, schoolId: school, completedAt: null, excusedAt: null });
  });

  it("the learner's list and the targeted review ignore the class they left", async () => {
    const items = await reads.learnerRetentionItems(db as never, { schoolId: school, studentId: student }, DUE_AT, { enabled: true });
    expect(items.map((i) => i.id)).not.toContain(`${p}-i-old`);
    const { publishedReleaseForLearner } = await import("@/lib/learning-authority/publishedReleases");
    const t = await target(db as never, { schoolId: school, studentId: student }, `${p}-i-old`, DUE_AT, publishedReleaseForLearner(4)!, { enabled: true });
    expect(t).toEqual({ ok: false, code: "NOT_AVAILABLE" });
  });

  it("the old class teacher sees the record as LEFT_CLASS, not missed or due", async () => {
    const v = await reads.teacherRetentionOverview(db as never, { id: teacher, role: "TEACHER", schoolId: school }, clsOld, DUE_AT, { enabled: true });
    expect(v.state).toBe("OK");
    if (v.state !== "OK") return;
    const row = v.learners.flatMap((l) => l.items).find((i) => i.id === `${p}-i-old`);
    expect(row?.state).toBe("LEFT_CLASS");
    expect(v.objectives[0].counts).toMatchObject({ LEFT_CLASS: 1, DUE: 0, MISSED: 0 });
  });
});
