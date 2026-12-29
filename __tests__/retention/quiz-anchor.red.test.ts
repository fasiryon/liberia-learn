/**
 * D-RET anchor (CoS B3, owner ChatGPT correction 6): the obj4 retention task is due >= 7 days after the learner's quiz part A
 * attempt, not after lesson completion. A plan DECLARES its anchor; a QUIZ_PART_A_ATTEMPT plan schedules only from a
 * supplied quiz part A attempt and is refused without one (never guessed from completion time). Plans without an anchor
 * keep today's lesson-completion behaviour and their pinned hashes byte-for-byte.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPlanResolver, retentionPlanHash } from "@/lib/retention/planResolver";
import { buildRetentionItems } from "@/lib/retention/scheduleItems";
import { fixtureRetentionPlan } from "./fixtureResolver";

const base = { schoolId: "s", studentId: "st", classId: "c", scheduledWorkId: "sw", timezone: "Africa/Monrovia" };

describe("plan anchor", () => {
  it("a plan without an anchor keeps its legacy hash exactly", () => {
    const plan = fixtureRetentionPlan();
    const legacy = `sha256:${createHash("sha256").update(JSON.stringify({ contentId: plan.contentId, packageId: plan.packageId, version: plan.version,
      tasks: plan.tasks.map((t) => ({ taskId: t.taskId, objectiveId: t.objectiveId, component: t.component, required: t.required, delayDays: t.delayDays })) })).digest("hex")}`;
    expect(plan.packageHash).toBe(legacy);
  });
  it("the anchor is pinned: adding it without re-hashing is refused", () => {
    const plan = fixtureRetentionPlan();
    expect(() => createPlanResolver([{ ...plan, anchor: "QUIZ_PART_A_ATTEMPT" } as never])).toThrow("retention_plan_hash_mismatch");
    const anchored = fixtureRetentionPlan({ anchor: "QUIZ_PART_A_ATTEMPT" } as never);
    expect(anchored.packageHash).not.toBe(plan.packageHash);
    expect(createPlanResolver([anchored])(anchored.contentId)).toMatchObject({ anchor: "QUIZ_PART_A_ATTEMPT" });
  });
  it("an unknown anchor is refused", () => {
    const body = { ...fixtureRetentionPlan(), anchor: "HOMEWORK_DONE" } as never as Parameters<typeof retentionPlanHash>[0];
    expect(() => createPlanResolver([{ ...body, packageHash: retentionPlanHash(body) } as never])).toThrow("retention_plan_anchor_unknown");
  });
});

describe("items from a QUIZ_PART_A_ATTEMPT plan", () => {
  const plan = fixtureRetentionPlan({ anchor: "QUIZ_PART_A_ATTEMPT" } as never);
  it("are refused without a quiz part A attempt (never anchored at completion time)", () => {
    expect(() => buildRetentionItems({ ...base, plan, anchorAt: new Date("2026-11-20T10:00:00Z") })).toThrow("retention_anchor_quiz_part_a_required");
  });
  it("are due >= 7 days after the attempt, however late the completion", () => {
    const items = buildRetentionItems({ ...base, plan, anchorAt: new Date("2026-11-20T10:00:00Z"),
      quizPartAAttempt: { attemptId: "att-1", submittedAt: new Date("2026-11-11T10:00:00Z") } });
    expect(items.every((i) => i.anchorAt.toISOString() === "2026-11-11T10:00:00.000Z" && i.minDueDate === "2026-11-18")).toBe(true);
  });
  it("refuse an attempt submitted after the completion being recorded", () => {
    expect(() => buildRetentionItems({ ...base, plan, anchorAt: new Date("2026-11-11T10:00:00Z"),
      quizPartAAttempt: { attemptId: "att-1", submittedAt: new Date("2026-11-12T10:00:00Z") } })).toThrow("retention_anchor_attempt_after_completion");
  });
});

describe("items from a plan without an anchor", () => {
  it("still anchor at completion (unchanged behaviour)", () => {
    const items = buildRetentionItems({ ...base, plan: fixtureRetentionPlan(), anchorAt: new Date("2026-11-11T10:00:00Z") });
    expect(items.every((i) => i.minDueDate === "2026-11-18")).toBe(true);
  });
});
