/**
 * Package Contract v2 step 5 (owner ruling B1, 12-03): the D-RET scheduler binding. Base: D-RET M1 7cd93da8 (Atlas R3).
 * 5a (plan time): a timed task leaves the pending list ONLY when D-RET can deliver it: DELAYED timing, a delay the
 *     scheduler policy accepts (>= MIN_DELAY_DAYS), a kind that maps to a D-RET component, and an optional extension
 *     stays optional. END_OF_LESSON transfer/extension are NOT scheduler work and stay pending (open contract question).
 * 5b (post-author): the exact D-RET plan candidate for a package, hash-pinned and validated by createPlanResolver
 *     exactly as a production plan would be, WITHOUT being added to PRODUCTION_RETENTION_PLANS.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dretComponentFor, isPlanLiveEligible, retentionPlanCandidate, validatePackagePlan, DRET_BOUND_SOURCES } from "@/lib/content-factory/v2/packageContract";
import { createPlanResolver, PRODUCTION_RETENTION_PLANS } from "@/lib/retention/planResolver";
import { MIN_DELAY_DAYS } from "@/lib/retention/schedulePolicy";

type T = { id: string; kind: string; timing: string; delayDays?: number; optional?: boolean; scoring?: string; objectiveIds: string[] };
const task = (over: Partial<T>): T => ({ id: "t", kind: "DELAYED_RETRIEVAL", timing: "DELAYED", delayDays: 7, scoring: "KEYED", objectiveIds: ["obj-1"], ...over });

describe("5a: which timed tasks D-RET can deliver", () => {
  it("delayed retrieval at the policy minimum maps to RETENTION_REVIEW", () => {
    expect(dretComponentFor(task({}) as never)).toBe("RETENTION_REVIEW");
    expect(MIN_DELAY_DAYS).toBe(7);
  });
  it("a delay below the scheduler minimum is not bindable", () => {
    expect(dretComponentFor(task({ delayDays: 6 }) as never)).toBeNull();
  });
  it("delayed transfer -> TRANSFER_TASK; delayed optional extension -> EXTENSION; required extension is refused", () => {
    expect(dretComponentFor(task({ kind: "TRANSFER_TASK" }) as never)).toBe("TRANSFER_TASK");
    expect(dretComponentFor(task({ kind: "EXTENSION", optional: true }) as never)).toBe("EXTENSION");
    expect(dretComponentFor(task({ kind: "EXTENSION", optional: false }) as never)).toBeNull();
  });
  it("END_OF_LESSON transfer and extension are not scheduler work: they stay pending", () => {
    expect(dretComponentFor(task({ kind: "TRANSFER_TASK", timing: "END_OF_LESSON", delayDays: undefined }) as never)).toBeNull();
    expect(dretComponentFor(task({ kind: "EXTENSION", timing: "END_OF_LESSON", delayDays: undefined, optional: true }) as never)).toBeNull();
  });
  it("an unknown delayed kind is not bindable (fail closed)", () => {
    expect(dretComponentFor(task({ kind: "SUMMATIVE_EXAM" }) as never)).toBeNull();
  });
});

describe("5a: the G4 Fractions obj4 order after the binding", () => {
  it("the 7-day retention task is bound; transfer-new and extension-optional (END_OF_LESSON) remain pending, so the plan is still NOT live-eligible", async () => {
    const { buildGovernedOrder } = await import("@/lib/content-factory/v2/governedOrder");
    const plan = validatePackagePlan(buildGovernedOrder({ orderPath: "curriculum/factory-orders/g4-fractions-obj4/order.json", repositoryCommit: "0".repeat(40) }).blueprint);
    expect(plan.deliveryPending).toEqual(["D-RET:g4-frac-obj4-transfer-new", "D-RET:g4-frac-obj4-extension-optional"]);
    expect(isPlanLiveEligible(plan)).toBe(false);
  });
});

describe("5a: the binding is to the exact Atlas-reviewed D-RET source", () => {
  it("every bound D-RET source file matches its pinned sha256 (a change requires a reviewed re-pin)", () => {
    expect(Object.keys(DRET_BOUND_SOURCES).sort()).toEqual(["lib/retention/planResolver.ts", "lib/retention/schedulePolicy.ts"]);
    for (const [file, sha] of Object.entries(DRET_BOUND_SOURCES))
      expect(createHash("sha256").update(readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex"), file).toBe(sha);
  });
});

describe("5b: retention plan candidate (never registered)", () => {
  const blueprint = { assessmentPlan: [task({ id: "ret-7d", delayDays: 7 }), task({ id: "ret-14d", delayDays: 14, objectiveIds: ["obj-1", "obj-2"] }), task({ id: "eol", kind: "TRANSFER_TASK", timing: "END_OF_LESSON", delayDays: undefined })],
    objectives: [{ id: "obj-1", scope: "REQUIRED" }] };
  it("builds a hash-pinned plan of exactly the bound tasks that createPlanResolver accepts", () => {
    const plan = retentionPlanCandidate(blueprint as never, { contentId: "c-1", packageId: "pkg-1", version: "1.0.0" });
    expect(plan.tasks.map((t) => [t.taskId, t.component, t.delayDays, t.required])).toEqual([["ret-7d", "RETENTION_REVIEW", 7, true], ["ret-14d", "RETENTION_REVIEW", 14, true], ["ret-14d", "RETENTION_REVIEW", 14, true]]);
    expect(plan.tasks.map((t) => t.objectiveId)).toEqual(["obj-1", "obj-1", "obj-2"]);
    expect(createPlanResolver([plan])("c-1")?.packageHash).toBe(plan.packageHash);
  });
  it("a package with no bound task has no candidate (D-RET refuses empty plans)", () => {
    expect(() => retentionPlanCandidate({ assessmentPlan: [], objectives: [] } as never, { contentId: "c", packageId: "p", version: "1" })).toThrow("retention_plan_tasks_required");
  });
  it("the production registry stays empty and frozen", () => {
    expect(PRODUCTION_RETENTION_PLANS).toEqual([]);
    expect(Object.isFrozen(PRODUCTION_RETENTION_PLANS)).toBe(true);
  });
});
