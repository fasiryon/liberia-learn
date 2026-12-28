/**
 * TEST-ONLY retention plan fixture (CoS guardrail 2). No runtime module may import this file; plan-resolver.test.ts
 * enforces it. Synthetic content ids only.
 */
import { retentionPlanHash, type RetentionPlan, type RetentionPlanBody } from "@/lib/retention/planResolver";

export function fixtureRetentionPlan(over: Partial<RetentionPlanBody> = {}): RetentionPlan {
  const body: RetentionPlanBody = {
    contentId: "fixture-dret-lesson-001",
    packageId: "fixture-dret-package",
    version: "1.0.0",
    tasks: [
      { taskId: "ret-1", objectiveId: "fixture-obj-a", component: "RETENTION_REVIEW", required: true, delayDays: 7 },
      { taskId: "xfer-1", objectiveId: "fixture-obj-a", component: "TRANSFER_TASK", required: true, delayDays: 7 },
      { taskId: "ext-1", objectiveId: "fixture-obj-a", component: "EXTENSION", required: false, delayDays: 7 },
    ],
    ...over,
  };
  return { ...body, packageHash: retentionPlanHash(body) };
}
