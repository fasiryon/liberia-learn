/**
 * D-RET completion hook (spec §3 "Create"; CoS decision 2). Retention items are created ONLY by the server, from the
 * governed lesson completion, in the SAME transaction as the completion claim. With DRET_ENABLED off, and with it on
 * but no pinned plan (the production registry is empty today), completion behaves exactly as before: the same
 * database calls in the same order, the same result, no transaction and no retention write.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeStudentProgress } from "../helpers/fakeStudentProgress";
import { RETENTION_SCHEDULE_POLICY_ID } from "@/lib/retention/schedulePolicy";
import { createPlanResolver } from "@/lib/retention/planResolver";
import { fixtureRetentionPlan } from "./fixtureResolver";

const h = vi.hoisted(() => ({ log: [] as string[], progress: null as any, items: [] as any[], timezone: "Africa/Monrovia", failItems: false }));

vi.mock("@/lib/audit", () => ({ logAudit: vi.fn(async () => undefined) }));
vi.mock("@/lib/metrics/events", () => ({ recordMetricEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/mastery/resolveStrand", () => ({ resolveMasteryStrandForLesson: vi.fn(async () => null) }));
vi.mock("@/lib/certificates/autoAwardCertificate", () => ({ checkAndAwardCertificate: vi.fn(async () => undefined) }));
vi.mock("@/lib/intelligence/actionEngine", () => ({ resolveActionsOnLessonComplete: vi.fn(async () => undefined) }));
vi.mock("@/lib/lesson-notifications", () => ({ notifyLessonCompletion: vi.fn(async () => undefined) }));
vi.mock("@/lib/mastery/masteryService", () => ({ updateMasteryProfile: vi.fn(async () => undefined) }));
vi.mock("@/lib/autonomous/signals/productSignalService", () => ({ logProductSignal: vi.fn(async () => undefined) }));
vi.mock("@/lib/gamification/streakService", () => ({ updateStreak: vi.fn(async () => undefined) }));
vi.mock("@/lib/content-bundle/persistence/scheduledWork", () => ({ classifyScheduledWork: () => "LEGACY_UNPINNED" }));
vi.mock("@/lib/db", () => {
  const delegates = (scope: string) => {
    const logged = (name: string, fn: (...a: any[]) => any) => async (...a: any[]) => { h.log.push(`${scope}${name}`); return fn(...a); };
    return {
      scheduledWork: { findUnique: logged("scheduledWork.findUnique", async () => ({
        id: "sw-1", contentId: "fixture-dret-lesson-001", classId: "class-1",
        class: { id: "class-1", schoolId: "school-1", School: { name: "Fixture School" } },
        content: { grade: 4, subject: "MATH", title: "t", payload: {}, deliveryProfile: null, moeAlignments: [], waecSyllabusTopics: [] },
      })) },
      student: { findUnique: logged("student.findUnique", async () => ({ id: "student-1", user: { name: "Learner" } })) },
      enrollment: { findUnique: logged("enrollment.findUnique", async () => ({ id: "enr-1" })) },
      school: { findUnique: logged("school.findUnique", async () => ({ timezone: h.timezone })) },
      studentProgress: {
        findUnique: logged("studentProgress.findUnique", (a: any) => h.progress.delegate.findUnique(a)),
        createMany: logged("studentProgress.createMany", (a: any) => h.progress.delegate.createMany(a)),
        updateMany: logged("studentProgress.updateMany", (a: any) => h.progress.delegate.updateMany(a)),
      },
      retentionScheduleItem: { createMany: logged("retentionScheduleItem.createMany", async ({ data }: any) => {
        if (h.failItems) throw new Error("simulated item write failure");
        h.items.push(...data); return { count: data.length };
      }) },
    };
  };
  const prisma: any = delegates("");
  prisma.$transaction = async (fn: (tx: any) => Promise<unknown>) => {
    h.log.push("$transaction");
    // Rollback semantics for the fake: snapshot progress rows and restore them if the callback throws.
    const snapshot = h.progress.rows.map((r: any) => ({ ...r }));
    try { return await fn(delegates("tx.")); } catch (e) {
      h.progress.rows.splice(0, h.progress.rows.length, ...snapshot); throw e;
    }
  };
  return { prisma };
});

import { completeScheduledLesson } from "@/lib/student/completeScheduledLesson";

const user = { id: "user-1", schoolId: "school-1" };
const fixtureResolver = createPlanResolver([fixtureRetentionPlan()]);
const run = async (deps?: Parameters<typeof completeScheduledLesson>[1]) => {
  h.log = []; h.items = []; h.progress = createFakeStudentProgress();
  const result = await completeScheduledLesson({ user, scheduledWorkId: "sw-1" }, deps);
  return { result, log: [...h.log], items: [...h.items] };
};

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-11-11T10:00:00Z")); h.timezone = "Africa/Monrovia"; h.failItems = false; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("flag off, or no pinned plan: completion is unchanged", () => {
  it("flag off: identical calls and result with or without a resolver; no transaction, no retention write", async () => {
    vi.stubEnv("DRET_ENABLED", "");
    const baseline = await run();
    const withFixture = await run({ planResolver: fixtureResolver });
    expect(withFixture.log).toEqual(baseline.log);
    expect(withFixture.result).toEqual(baseline.result);
    expect(baseline.log.some((c) => c.startsWith("tx.") || c === "$transaction" || c.includes("retentionScheduleItem") || c.includes("school."))).toBe(false);
    expect(baseline.result).toMatchObject({ replayed: false });
  });
  it("flag on with the production resolver (empty registry): identical to flag off", async () => {
    vi.stubEnv("DRET_ENABLED", "");
    const off = await run();
    vi.stubEnv("DRET_ENABLED", "true");
    const on = await run();
    expect(on.log).toEqual(off.log);
    expect(on.result).toEqual(off.result);
    expect(on.items).toEqual([]);
  });
  it("flag values other than true leave it off", async () => {
    for (const v of ["1", "yes", "on", "false", "enabled"]) {
      vi.stubEnv("DRET_ENABLED", v);
      const r = await run({ planResolver: fixtureResolver });
      expect(r.items, v).toEqual([]);
      expect(r.log, v).not.toContain("$transaction");
    }
  });
});

describe("flag on with a pinned plan: items are created in the completion transaction", () => {
  it("claims completion and creates one item per task inside one transaction", async () => {
    vi.stubEnv("DRET_ENABLED", "true");
    const { log, items, result } = await run({ planResolver: fixtureResolver });
    const tx = log.indexOf("$transaction");
    expect(tx).toBeGreaterThan(-1);
    expect(log.slice(tx + 1, tx + 4)).toEqual(["tx.studentProgress.updateMany", "tx.school.findUnique", "tx.retentionScheduleItem.createMany"]);
    expect(log).not.toContain("retentionScheduleItem.createMany"); // never outside the transaction
    expect(result).toMatchObject({ replayed: false });
    const plan = fixtureRetentionPlan();
    expect(items).toHaveLength(plan.tasks.length);
    expect(items[0]).toEqual({
      schoolId: "school-1", studentId: "student-1", classId: "class-1", scheduledWorkId: "sw-1", contentId: plan.contentId,
      packageId: plan.packageId, packageVersion: plan.version, packageHash: plan.packageHash,
      taskId: "ret-1", objectiveId: "fixture-obj-a", component: "RETENTION_REVIEW", required: true,
      policyId: RETENTION_SCHEDULE_POLICY_ID, delayDays: 7, anchorAt: new Date("2026-11-11T10:00:00Z"), minDueDate: "2026-11-18",
    });
    expect(items.find((i) => i.component === "EXTENSION")).toMatchObject({ required: false });
  });
  it("the due date uses the school timezone (23:30 UTC is the next day in Lagos)", async () => {
    vi.stubEnv("DRET_ENABLED", "true");
    vi.setSystemTime(new Date("2026-11-11T23:30:00Z"));
    h.timezone = "Africa/Lagos";
    const { items } = await run({ planResolver: fixtureResolver });
    expect(items.length).toBe(fixtureRetentionPlan().tasks.length);
    expect(items.every((i) => i.minDueDate === "2026-11-19")).toBe(true);
  });
  it("a replay (completion already claimed) creates nothing", async () => {
    vi.stubEnv("DRET_ENABLED", "true");
    h.log = []; h.items = []; h.progress = createFakeStudentProgress();
    h.progress.seed({ studentId: "user-1", scheduledWorkId: "sw-1", completedAt: new Date("2026-11-10T09:00:00Z") });
    const result = await completeScheduledLesson({ user, scheduledWorkId: "sw-1" }, { planResolver: fixtureResolver });
    expect(result).toMatchObject({ replayed: true });
    expect(h.items).toEqual([]);
    expect(h.log).not.toContain("$transaction");
  });
  it("if the item write fails, the completion claim rolls back with it (never completed without its items)", async () => {
    vi.stubEnv("DRET_ENABLED", "true");
    h.failItems = true;
    h.log = []; h.items = []; h.progress = createFakeStudentProgress();
    await expect(completeScheduledLesson({ user, scheduledWorkId: "sw-1" }, { planResolver: fixtureResolver })).rejects.toThrow();
    expect(h.progress.rows.every((r: any) => r.completedAt == null)).toBe(true);
  });
});

describe("a QUIZ_PART_A_ATTEMPT plan on the lesson-completion path (CoS B3)", () => {
  it("refuses completion with 409 quiz_part_a_required: no completion row, no items (this path has no quiz part A attempt)", async () => {
    vi.stubEnv("DRET_ENABLED", "true");
    const anchored = createPlanResolver([fixtureRetentionPlan({ anchor: "QUIZ_PART_A_ATTEMPT" } as never)]);
    h.log = []; h.items = []; h.progress = createFakeStudentProgress();
    await expect(completeScheduledLesson({ user, scheduledWorkId: "sw-1" }, { planResolver: anchored })).rejects.toMatchObject({ status: 409, message: "quiz_part_a_required" });
    expect(h.items).toHaveLength(0);
    expect(h.progress.rows.every((r: any) => !r.completedAt)).toBe(true);
  });
});
