import { beforeEach, expect, it, vi } from "vitest";
import { GRADE4_MATH_ONTOLOGY_RELEASE as release, deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";
import { governedInventoryForRelease } from "@/lib/learning-authority/governedInventoryRuntime";
import { retentionPlanHash } from "@/lib/retention/planResolver";
const state = vi.hoisted(() => ({ db: null as any, action: null as any }));
vi.mock("@/lib/db", () => ({ get prisma() { return state.db; } }));
vi.mock("@/lib/learning-authority/learningDecisionStore", () => ({ decideLearningAction: vi.fn(async () => ({ decision: state.action })) }));
import { issueOfflineRetentionPackage, synchronizeOfflineRetentionSubmission } from "@/lib/retention/offlineService";

const viewer = { id: "offline-user", schoolId: "offline-school", role: "STUDENT" };
const issue = { contractVersion: "dret-offline/1.0.0", issuanceOperationId: "f804c999-2aeb-4139-b60c-61297e10c0c0", retentionItemId: "retention-item", deviceId: "offline-device" };
const activity = governedInventoryForRelease(release).activities.find(a =>
  !release.prerequisites.some(edge => edge.toConceptId === a.conceptId))!;
const basePlan = { contentId: "source-content", packageId: "source-plan", version: "1", tasks: [{ taskId: "review-task", objectiveId: activity.objectiveId,
  component: "RETENTION_REVIEW" as const, required: true, delayDays: 7 }] };
const plan = { ...basePlan, packageHash: retentionPlanHash(basePlan) };
let clock: Date;
let rows: Map<string, any>;
let item: any;
let audit: ReturnType<typeof vi.fn>;
let authorized: boolean;
const options = () => ({ db: state.db, now: () => clock, planResolver: () => plan });
const request = (pkg: Awaited<ReturnType<typeof issueOfflineRetentionPackage>>, fields = {}) => ({
  contractVersion: "dret-offline/1.0.0", operationId: "d5a98b53-a492-4a28-af5e-4be6cdb48f8e", packageId: pkg.id,
  packageIdentity: pkg.identity, deviceId: issue.deviceId, answerIndex: 0, clientClaimedCompletedAt: "2099-01-01T00:00:00.000Z", ...fields,
});
beforeEach(() => {
  vi.stubEnv("DRET_ENABLED", "true");
  clock = new Date("2026-11-01T12:00:00.000Z");
  rows = new Map();
  authorized = true;
  item = { id: issue.retentionItemId, schoolId: viewer.schoolId, studentId: "offline-student", classId: "offline-class", scheduledWorkId: "offline-work",
    contentId: plan.contentId, packageId: plan.packageId, packageVersion: plan.version, packageHash: plan.packageHash,
    taskId: "review-task", objectiveId: activity.objectiveId, policyId: "liberialearn-retention-schedule/1.0.0", delayDays: 7,
    anchorAt: new Date("2026-11-01T10:00:00.000Z"), minDueDate: "2026-11-08", firstDueOn: "2026-11-08", component: "RETENTION_REVIEW", required: true, currentGrade: 4, classSubject: "MATH",
    completedAt: null, completedEvidenceId: null, excusedAt: null, dueOnAtCompletion: null, lastGraceDayAtCompletion: null, timeliness: null };
  state.action = { id: "server-decision", status: "SELECTED", action: { itemId: activity.activityId },
    ontologyReleaseId: release.id, ontologyReleaseIdentity: deterministicReleaseIdentity(release), learnerStateRevision: "revision-1" };
  audit = vi.fn(async () => ({ id: "required-audit" }));
  state.db = {
    $transaction: async (fn: (tx: any) => Promise<unknown>) => fn(state.db),
    $queryRaw: vi.fn(async (sql: { sql: string }) => sql.sql.includes('FROM "User"')
      ? [{ id: viewer.id, role: "STUDENT", schoolId: viewer.schoolId }]
      : sql.sql.includes('FROM "Student"') ? authorized ? [{ id: "offline-student" }] : [] : item ? [item] : []),
    school: { findUnique: vi.fn(async () => ({ timezone: "Africa/Monrovia" })) },
    academicYear: { findFirst: vi.fn(async () => ({ terms: [{ startDate: new Date("2026-09-01"), endDate: new Date("2026-12-31") }] })) },
    schoolClosure: { findMany: vi.fn(async () => []) },
    auditLog: { create: audit },
    learningEvent: {
      findUnique: vi.fn(async ({ where }: any) => rows.get(where.id) ?? null),
      create: vi.fn(async ({ data }: any) => { if (rows.has(data.id)) throw Object.assign(new Error("unique"), { code: "P2002" }); rows.set(data.id, data); return data; }),
    },
  };
});

it("prefetches a server-bound package before DUE without leaking protected scoring/support fields", async () => {
  const pkg = await issueOfflineRetentionPackage(viewer, issue, options());
  expect(pkg.item.id).toBe(item.id); expect(pkg.issuedAt).toBe(clock.toISOString());
  expect(pkg.learnerItem.id).toBe(activity.activityId);
  for (const field of ["correctIndex", "correctAnswer", "hint", "workedExample"]) expect(JSON.stringify(pkg)).not.toContain(`"${field}"`);
  expect(audit).toHaveBeenCalledTimes(1);
  expect(await issueOfflineRetentionPackage(viewer, issue, options())).toEqual(pkg);
});
it("extended disconnection and a hostile future clock are preserved as pending, never practice or late", async () => {
  const pkg = await issueOfflineRetentionPackage(viewer, issue, options());
  clock = new Date("2026-12-01T12:00:00.000Z");
  const result = await synchronizeOfflineRetentionSubmission(viewer, request(pkg), options());
  expect(result).toMatchObject({ outcome: "PENDING_VERIFICATION", retentionCredit: false,
    clientClaimedCompletedAt: "2099-01-01T00:00:00.000Z", verifiedCompletedAt: null, evidenceId: null,
    packageIssuedAt: "2026-11-01T12:00:00.000Z", serverReceivedAt: clock.toISOString() });
  expect([...rows.values()].filter(row => row.eventType === "learning.canonical.mastery_update.v1")).toHaveLength(0);
});
it("lost-response replay returns the exact original durable receipt and does not audit twice", async () => {
  const pkg = await issueOfflineRetentionPackage(viewer, issue, options());
  const first = await synchronizeOfflineRetentionSubmission(viewer, request(pkg), options());
  clock = new Date("2026-12-01T12:00:00.000Z");
  expect(await synchronizeOfflineRetentionSubmission(viewer, request(pkg), options())).toEqual(first);
  expect(audit).toHaveBeenCalledTimes(2); // package + first submission
  await expect(synchronizeOfflineRetentionSubmission(viewer, request(pkg, { answerIndex: 1 }), options())).rejects.toMatchObject({ status: 409 });
  expect(rows.size).toBe(2);
});
it("refuses a foreign device or changed package identity without adding a submission", async () => {
  const pkg = await issueOfflineRetentionPackage(viewer, issue, options());
  await expect(synchronizeOfflineRetentionSubmission(viewer, request(pkg, { deviceId: "different-device" }), options())).rejects.toMatchObject({ status: 404 });
  await expect(synchronizeOfflineRetentionSubmission(viewer, request(pkg, { packageIdentity: `sha256:${"c".repeat(64)}` }), options())).rejects.toMatchObject({ status: 409 });
  expect(rows.size).toBe(1);
});
it("legitimate changed item authority is retained pending rather than credited or silently discarded", async () => {
  const pkg = await issueOfflineRetentionPackage(viewer, issue, options());
  item = null;
  expect(await synchronizeOfflineRetentionSubmission(viewer, request(pkg), options())).toMatchObject({ outcome: "PENDING_VERIFICATION", retentionCredit: false });
});
it("required audit failure rejects the submission; native proof separately verifies rollback", async () => {
  const pkg = await issueOfflineRetentionPackage(viewer, issue, options());
  audit.mockRejectedValueOnce(new Error("audit unavailable"));
  await expect(synchronizeOfflineRetentionSubmission(viewer, request(pkg), options())).rejects.toThrow("audit unavailable");
});
it("a revoked enrollment cannot create a pending school write or bypass authority on replay", async () => {
  const pkg = await issueOfflineRetentionPackage(viewer, issue, options());
  await synchronizeOfflineRetentionSubmission(viewer, request(pkg), options());
  authorized = false;
  await expect(synchronizeOfflineRetentionSubmission(viewer, request(pkg), options())).rejects.toMatchObject({ status: 404 });
  await expect(synchronizeOfflineRetentionSubmission(viewer, request(pkg, { operationId: "7220d094-9abc-47d9-887c-089a91ddc63e" }), options())).rejects.toMatchObject({ status: 404 });
  expect(rows.size).toBe(2);
});
