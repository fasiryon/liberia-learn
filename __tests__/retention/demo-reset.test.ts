/**
 * Migration-validator P2 (2026-11-13): RetentionScheduleItem references ScheduledWork/Student/Class with RESTRICT, so
 * the demo reset (which deletes StudentProgress then ScheduledWork in one transaction) must first delete the demo
 * schools' retention items, or a reset fails once a demo learner has a timed task. The native suite proves it live.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("demo reset clears D-RET rows before the rows they reference", () => {
  it("deletes the demo schools' retention items (scoped by schoolId) before ScheduledWork in the reset transaction", () => {
    const src = readFileSync("lib/demo/reset.ts", "utf8");
    const items = src.search(/prisma\.retentionScheduleItem\.deleteMany\(\{\s*where:\s*\{\s*schoolId:\s*\{\s*in:\s*schoolIds\s*\}/);
    const work = src.indexOf("prisma.scheduledWork.deleteMany(");
    expect(items, "retentionScheduleItem.deleteMany scoped to schoolIds").toBeGreaterThan(-1);
    expect(work).toBeGreaterThan(-1);
    expect(items).toBeLessThan(work);
    expect(src.indexOf("prisma.$transaction([")).toBeLessThan(items);
  });
});
