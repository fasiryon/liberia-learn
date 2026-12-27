import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { GRADE4_MATH_ONTOLOGY_RELEASE as release, deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";
import { governedInventoryForRelease } from "@/lib/learning-authority/governedInventoryRuntime";
import { createGovernedEvidence } from "@/lib/learning-evidence/evidenceContract";
import { retentionPlanHash, createPlanResolver } from "@/lib/retention/planResolver";
import type { IssuedRetentionPackage, OfflineViewer } from "@/lib/retention/offlineTypes";

let admitted = false;
try {
  const url = new URL(process.env.DATABASE_URL ?? "");
  admitted = process.env.LL_DRET_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" &&
    /^\/t2_dret_offline_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1";
} catch { /* Explicit native gate only. */ }
if (process.env.LL_DRET_DB_TEST === "1" && !admitted) throw new Error("T2 Phase1 native requires its exact disposable loopback database boundary");

describe.skipIf(!admitted)("D-RET Phase1 actual journal, authority and audit transactions (native pool-1)", () => {
  let db: PrismaClient, other: PrismaClient;
  let issue: typeof import("@/lib/retention/offlineService").issueOfflineRetentionPackage;
  let submit: typeof import("@/lib/retention/offlineService").synchronizeOfflineRetentionSubmission;
  let own: typeof import("@/lib/retention/offlineService").ownOfflineRetentionReceipts;
  let teacherPending: typeof import("@/lib/retention/offlineService").pendingOfflineRetentionForClass;
  let write: typeof import("@/lib/learning-state/masteryWriter").appendCanonicalMasteryUpdate;
  const prefix = `t2off-${Date.now().toString(36)}`;
  const schoolId = prefix + "-school", classId = prefix + "-class", teacherId = prefix + "-teacher";
  const contentId = prefix + "-content", workId = prefix + "-work";
  const activity = governedInventoryForRelease(release).activities.find(a =>
    !release.prerequisites.some(edge => edge.toConceptId === a.conceptId))!;
  const body = { contentId, packageId: prefix + "-plan", version: "1.0.0", tasks: [
    { taskId: "review-a", objectiveId: activity.objectiveId, component: "RETENTION_REVIEW" as const, required: true, delayDays: 7 },
    { taskId: "review-b", objectiveId: activity.objectiveId, component: "RETENTION_REVIEW" as const, required: true, delayDays: 7 },
  ] };
  const plan = { ...body, packageHash: retentionPlanHash(body) };
  const resolver = createPlanResolver([plan]);
  let n = 0;
  async function learner(tag: string, dates?: { anchorAt: Date; minDueDate: string }) {
    n++;
    const userId = `${prefix}-${tag}-${n}`, studentId = userId + "-student";
    await db.user.create({ data: { id: userId, email: `${userId}@synthetic.invalid`, role: "STUDENT", schoolId,
      name: "Synthetic offline learner", emailVerified: new Date(), privacyAcceptedAt: new Date(), tourCompletedAt: new Date(), welcomeCompletedAt: new Date() } });
    await db.student.create({ data: { id: studentId, userId, currentGrade: 4 } });
    await db.enrollment.create({ data: { studentId, classId } });
    const items: string[] = [];
    for (const task of plan.tasks) {
      const id = `${userId}-${task.taskId}`;
      await db.retentionScheduleItem.create({ data: { id, schoolId, studentId, classId, scheduledWorkId: workId,
        contentId, packageId: plan.packageId, packageVersion: plan.version, packageHash: plan.packageHash,
        taskId: task.taskId, objectiveId: task.objectiveId, component: task.component, required: true,
        policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7,
        anchorAt: dates?.anchorAt ?? new Date("2026-11-02T10:00:00.000Z"), minDueDate: dates?.minDueDate ?? "2026-11-09",
        firstDueOn: dates?.minDueDate ?? "2026-11-09" } });
      items.push(id);
    }
    return { viewer: { id: userId, role: "STUDENT", schoolId }, studentId, items };
  }
  const provision = (viewer: OfflineViewer, itemId: string, now = new Date("2026-11-07T10:00:00.000Z")) => issue(viewer, {
    contractVersion: "dret-offline/1.0.0", issuanceOperationId: randomUUID(), retentionItemId: itemId, deviceId: "native-device",
  }, { db, now: () => now, planResolver: resolver });
  const response = (pkg: IssuedRetentionPackage, fields = {}) => ({ contractVersion: "dret-offline/1.0.0", operationId: randomUUID(),
    packageId: pkg.id, packageIdentity: pkg.identity, deviceId: pkg.deviceId, answerIndex: 0,
    clientClaimedCompletedAt: "2099-01-01T00:00:00.000Z", ...fields });
  async function canonical(who: Awaited<ReturnType<typeof learner>>, sessionId: string, at: Date,
    chosenActivity = activity.activityId, marker = false) {
    const item = release.items.find(i => i.id === chosenActivity)!;
    const binding = release.bindings.find(b => b.itemId === item.id)!;
    const evPolicy = release.evidencePolicies.find(p => p.id === binding.evidencePolicyId)!;
    const toolPolicy = release.toolPolicies.find(p => p.id === binding.toolPolicyId)!;
    const occurredAt = at.toISOString();
    const envelope = createGovernedEvidence({ evidenceId: "offline-proof-" + sessionId, idempotencyKey: sessionId, attemptId: sessionId,
      tenantId: schoolId, schoolId, learner: { studentId: who.studentId, studentUserId: who.viewer.id },
      objective: { conceptId: binding.conceptId, objectiveId: activity.objectiveId }, activity: { activityId: item.id, activityVersion: item.version },
      evidenceType: item.context, modality: "TEXT", occurredAt,
      performance: { outcome: "CORRECT", score: 1, maxScore: 1, correct: true, selectedAnswerIndex: item.correctIndex, signals: [] },
      provenance: { source: "ONLINE", actorId: who.viewer.id, actorRole: "STUDENT", runtime: "WEB", recordedAt: occurredAt, clientEventId: sessionId, syncBatchId: null },
      strength: { serverScored: true, humanVerified: false, assistanceUsed: false, retryCount: 0, hintCount: 0,
        independenceKey: sessionId, directness: "DIRECT", reliability: "VERIFIED", policyRef: evPolicy.version },
      offline: { isOffline: false, syncIdentity: null }, curriculum: { ontologyReleaseId: release.id, ontologyReleaseIdentity: deterministicReleaseIdentity(release) } });
    return write({ release, schoolId, studentId: who.studentId, studentUserId: who.viewer.id, sessionId, itemId: item.id,
      itemVersion: item.version, selectedAnswerIndex: item.correctIndex, occurredAt,
      admission: { decision: "ACCEPTED", reason: "native-server-verified", bindingId: binding.id, policyVersion: evPolicy.version,
        toolPolicyVersion: toolPolicy.version, legacyMasteryProjectionAllowed: false }, governedEvidence: envelope,
      ...(marker ? { serverTimeProof: { source: "/api/student/learning-authority/next-action" as const, observedAt: occurredAt, decisionId: sessionId } } : {}) });
  }
  beforeAll(async () => {
    process.env.DRET_ENABLED = "true";
    ({ prisma: db } = await import("@/lib/db"));
    other = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL! } } });
    ({ issueOfflineRetentionPackage: issue, synchronizeOfflineRetentionSubmission: submit,
      ownOfflineRetentionReceipts: own, pendingOfflineRetentionForClass: teacherPending } = await import("@/lib/retention/offlineService"));
    ({ appendCanonicalMasteryUpdate: write } = await import("@/lib/learning-state/masteryWriter"));
    await db.school.create({ data: { id: schoolId, name: "Synthetic T2 offline retention", timezone: "Africa/Monrovia", status: "ACTIVE" } });
    await db.user.create({ data: { id: teacherId, email: `${teacherId}@synthetic.invalid`, schoolId, role: "TEACHER" } });
    await db.class.create({ data: { id: classId, schoolId, teacherId, name: "Synthetic G4 offline", subject: "MATH", gradeLevel: 4 } });
    await db.curriculumContent.create({ data: { contentId, grade: 4, subject: "MATH", contentType: "lesson", status: "published", version: "1", hash: prefix, payload: {} } });
    await db.scheduledWork.create({ data: { id: workId, classId, contentId, createdById: teacherId, scheduledDate: new Date("2026-11-02") } });
    const year = await db.academicYear.create({ data: { schoolId, yearLabel: prefix, startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31"), isActive: true } });
    await db.term.create({ data: { academicYearId: year.id, name: "Synthetic term", startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31") } });
  }, 60000);
  afterAll(async () => { await other?.$disconnect(); await db?.$disconnect(); });

  it("preserves pre-DUE downloads across extended disconnection with manipulated clocks as pending, visible to learner and teacher", async () => {
    const a = await learner("extended");
    const pkg = await provision(a.viewer, a.items[0]);
    const sent = response(pkg);
    const receipt = await submit(a.viewer, sent, { db, now: () => new Date("2026-12-01T12:00:00Z") });
    expect(receipt).toMatchObject({ outcome: "PENDING_VERIFICATION", retentionCredit: false, verifiedCompletedAt: null,
      clientClaimedCompletedAt: sent.clientClaimedCompletedAt });
    expect(await own(a.viewer, db)).toContainEqual(receipt);
    expect((await teacherPending({ id: teacherId, role: "TEACHER", schoolId }, classId, db)).map(x => x.receipt.receiptId)).toContain(receipt.receiptId);
    const { learnerRetentionItems } = await import("@/lib/retention/reads");
    expect((await learnerRetentionItems(db, { schoolId, studentId: a.studentId }, new Date("2026-12-01"))).find(i => i.id === a.items[0]))
      .toMatchObject({ state: "PENDING_VERIFICATION", late: false, earnsRetentionCredit: false });
    expect((await db.retentionScheduleItem.findUniqueOrThrow({ where: { id: a.items[0] } })).completedAt).toBeNull();
    await db.enrollment.delete({ where: { studentId_classId: { studentId: a.studentId, classId } } });
    const pending = await teacherPending({ id: teacherId, role: "TEACHER", schoolId }, classId, db);
    expect(pending.map(x => x.receipt.receiptId)).not.toContain(receipt.receiptId);
    expect(await db.learningEvent.count({ where: { id: receipt.receiptId } })).toBe(1);
  });
  it("native audit failure rolls the submission journal back, then the exact original can be retried", async () => {
    const a = await learner("rollback"), pkg = await provision(a.viewer, a.items[0]), sent = response(pkg);
    await db.$executeRawUnsafe(`CREATE FUNCTION t2_retention_audit_fault() RETURNS trigger AS $$ BEGIN IF NEW."action" = 'retention.offline.submission.recorded' THEN RAISE EXCEPTION 't2_retention_audit_fault'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER t2_retention_audit_fault BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION t2_retention_audit_fault()`);
    try {
      await expect(submit(a.viewer, sent, { db })).rejects.toThrow(/t2_retention_audit_fault/);
      expect(await db.learningEvent.count({ where: { userId: a.viewer.id, eventType: "retention.offline.submission.v1" } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER t2_retention_audit_fault ON "AuditLog"`);
      await db.$executeRawUnsafe(`DROP FUNCTION t2_retention_audit_fault()`);
    }
    expect(await submit(a.viewer, sent, { db })).toMatchObject({ outcome: "PENDING_VERIFICATION" });
  });
  it("two pool-1 clients racing a replay produce one immutable receipt and one required audit", async () => {
    const a = await learner("race"), pkg = await provision(a.viewer, a.items[0]), sent = response(pkg);
    const [one, two] = await Promise.all([submit(a.viewer, sent, { db }), submit(a.viewer, sent, { db: other })]);
    expect(two).toEqual(one);
    expect(await db.learningEvent.count({ where: { userId: a.viewer.id, eventType: "retention.offline.submission.v1" } })).toBe(1);
    expect(await db.auditLog.count({ where: { userId: a.viewer.id, action: "retention.offline.submission.recorded" } })).toBe(1);
    await expect(submit(a.viewer, { ...sent, answerIndex: 1 }, { db })).rejects.toMatchObject({ status: 409 });
  });
  it("foreign learner/device and revoked enrollment cannot create even a pending school write", async () => {
    const a = await learner("owner"), b = await learner("foreign"), pkg = await provision(a.viewer, a.items[0]);
    await expect(submit(b.viewer, response(pkg), { db })).rejects.toMatchObject({ status: 404 });
    await expect(submit(a.viewer, response(pkg, { deviceId: "foreign-device" }), { db })).rejects.toMatchObject({ status: 404 });
    await db.enrollment.delete({ where: { studentId_classId: { studentId: a.studentId, classId } } });
    await expect(submit(a.viewer, response(pkg), { db })).rejects.toMatchObject({ status: 404 });
    expect(await db.learningEvent.count({ where: { userId: a.viewer.id, eventType: "retention.offline.submission.v1" } })).toBe(0);
  });
  it("recognizes one exact existing server-observed credit and never claims another same-objective item", async () => {
    const a = await learner("verified");
    await canonical(a, `${a.viewer.id}-prior`, new Date("2026-11-03T10:00:00Z"));
    const pkg = await provision(a.viewer, a.items[0]);
    const written = await canonical(a, pkg.decisionId, new Date("2026-11-10T10:00:00Z"), pkg.activityId, true);
    expect(written.update.event.type).toBe("GOVERNED_EVIDENCE");
    if (written.update.event.type !== "GOVERNED_EVIDENCE") throw new Error("Expected governed evidence");
    expect(written.update.event.retentionProbe).toBe(true);
    const answer = release.items.find(i => i.id === pkg.activityId)!.correctIndex;
    const sent = response(pkg, { answerIndex: answer });
    const before = await db.learningEvent.count({ where: { userId: a.viewer.id, eventType: "learning.canonical.mastery_update.v1" } });
    expect(await submit(a.viewer, sent, { db })).toMatchObject({ outcome: "RETENTION_RECORDED", retentionCredit: true,
      verifiedCompletedAt: "2026-11-10T10:00:00.000Z" });
    expect(await db.learningEvent.count({ where: { userId: a.viewer.id, eventType: "learning.canonical.mastery_update.v1" } })).toBe(before);
    expect((await db.retentionScheduleItem.findUniqueOrThrow({ where: { id: a.items[1] } })).completedAt).toBeNull();
  });
  it("an objective-based online claim of a different row cannot substitute for this package's exact item", async () => {
    const a = await learner("substitution");
    await canonical(a, `${a.viewer.id}-prior`, new Date("2026-11-03T10:00:00Z"));
    const pkg = await provision(a.viewer, a.items[1]);
    await canonical(a, pkg.decisionId, new Date("2026-11-10T10:00:00Z"), pkg.activityId, true);
    expect((await db.retentionScheduleItem.findUniqueOrThrow({ where: { id: a.items[0] } })).completedAt).not.toBeNull();
    expect((await db.retentionScheduleItem.findUniqueOrThrow({ where: { id: a.items[1] } })).completedAt).toBeNull();
    const answer = release.items.find(i => i.id === pkg.activityId)!.correctIndex;
    expect(await submit(a.viewer, response(pkg, { answerIndex: answer }), { db })).toMatchObject({ outcome: "PENDING_VERIFICATION", retentionCredit: false });
  });
  it("a canonical server-scored record without an online time attestation is not upgraded to verified capture", async () => {
    const a = await learner("weak-proof");
    await canonical(a, `${a.viewer.id}-prior`, new Date("2026-11-03T10:00:00Z"));
    const pkg = await provision(a.viewer, a.items[0]);
    await canonical(a, pkg.decisionId, new Date("2026-11-10T10:00:00Z"), pkg.activityId, false);
    const answer = release.items.find(i => i.id === pkg.activityId)!.correctIndex;
    expect(await submit(a.viewer, response(pkg, { answerIndex: answer }), { db })).toMatchObject({ outcome: "PENDING_VERIFICATION", retentionCredit: false });
  });
  it("subject-only teachers see only the original package subject, without exception or credit authority", async () => {
    const id = prefix + "-subject-teacher";
    await db.user.create({ data: { id, email: `${id}@synthetic.invalid`, schoolId, role: "TEACHER" } });
    const viewer = { id, schoolId, role: "TEACHER" };
    const a = await learner("subject"), pkg = await provision(a.viewer, a.items[0]);
    const receipt = await submit(a.viewer, response(pkg), { db });
    await db.teacherAssignment.create({ data: { schoolId, teacherId: id, classId, subject: "SCIENCE" } });
    await expect(teacherPending(viewer, classId, db)).rejects.toMatchObject({ status: 404 });
    await db.teacherAssignment.create({ data: { schoolId, teacherId: id, classId, subject: "MATH" } });
    expect((await teacherPending(viewer, classId, db)).map(r => r.receipt.receiptId)).toContain(receipt.receiptId);
    await db.class.update({ where: { id: classId }, data: { subject: "SCIENCE" } });
    try { expect(await teacherPending(viewer, classId, db)).toEqual([]); }
    finally { await db.class.update({ where: { id: classId }, data: { subject: "MATH" } }); }
    expect((await db.retentionScheduleItem.findUniqueOrThrow({ where: { id: a.items[0] } })).completedAt).toBeNull();
  });
  it("optionally provisions the authenticated browser fixture using the actual issuer, without a production plan-registry override", async () => {
    const output = process.env.T2_PHASE1_BROWSER_SEED_OUTPUT;
    if (!output) return;
    if (!output.startsWith("C:/liberia-learn/artifacts/v4-coordination/")) throw new Error("Unexpected browser fixture output");
    const a = await learner("browser");
    const bcrypt = await import("bcryptjs");
    const password = process.env.T2_PHASE1_BROWSER_PASSWORD;
    if (!password) throw new Error("Synthetic browser credential missing");
    await db.user.update({ where: { id: a.viewer.id }, data: { hashedPwd: await bcrypt.hash(password, 8) } });
    await db.user.update({ where: { id: teacherId }, data: { hashedPwd: await bcrypt.hash(password, 8), emailVerified: new Date(),
      privacyAcceptedAt: new Date(), tourCompletedAt: new Date(), welcomeCompletedAt: new Date() } });
    await db.dataPolicyAcceptance.create({ data: { userId: a.viewer.id, schoolId, policyKey: "terms_privacy", policyVersion: "2026-04", source: "local-synthetic-test" } });
    await db.dataPolicyAcceptance.create({ data: { userId: teacherId, schoolId, policyKey: "terms_privacy", policyVersion: "2026-04", source: "local-synthetic-test" } });
    const pkg = await provision(a.viewer, a.items[0]);
    const alternate = await provision(a.viewer, a.items[1]);
    writeFileSync(output, JSON.stringify({ viewer: a.viewer, studentId: a.studentId, email: `${a.viewer.id}@synthetic.invalid`,
      teacherId, teacherEmail: `${teacherId}@synthetic.invalid`, classId, pkg, alternate, correctAnswer: release.items.find(i => i.id === pkg.activityId)!.correctIndex }));
  });
});
