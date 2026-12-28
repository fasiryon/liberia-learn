/**
 * D-RET plan resolver (CoS guardrails, 2026-11-13). Lesson completion learns which timed tasks a lesson has only from a
 * hash-pinned registry of v2 package plans. Today the PRODUCTION registry is EMPTY: every lesson resolves to null and
 * completion creates nothing. A plan whose packageHash differs from its pinned entry is refused, never partially used.
 * The fixture resolver is test-only and no runtime module may import it.
 * Claim boundary: target 6 proven for the MECHANISM; no learner receives timed tasks until v2 package delivery ships.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCTION_RETENTION_PLANS, createPlanResolver, productionPlanResolver, retentionPlanHash, type RetentionPlan } from "@/lib/retention/planResolver";
import { fixtureRetentionPlan } from "./fixtureResolver";

const walk = (dir: string, out: string[] = []): string[] => { for (const n of readdirSync(dir)) { const p = join(dir, n);
  if (statSync(p).isDirectory()) { if (n !== "node_modules") walk(p, out); } else if (/\.(ts|tsx|mjs|cjs|js)$/.test(n)) out.push(p.split("\\").join("/")); } return out; };

describe("the production registry is empty today", () => {
  it("has no entries, is frozen, and resolves every lesson to null", () => {
    expect(PRODUCTION_RETENTION_PLANS).toEqual([]);
    expect(Object.isFrozen(PRODUCTION_RETENTION_PLANS)).toBe(true);
    expect(productionPlanResolver("any-content-id")).toBeNull();
    expect(productionPlanResolver(fixtureRetentionPlan().contentId)).toBeNull();
  });
});

describe("a pinned registry resolves only exact, hash-matching plans", () => {
  it("returns the pinned plan for its contentId, and the hash covers every field of the plan body", () => {
    const plan = fixtureRetentionPlan();
    const resolve = createPlanResolver([plan]);
    expect(resolve(plan.contentId)).toEqual(plan);
    expect(resolve("other-content")).toBeNull();
    expect(retentionPlanHash({ ...plan, version: "1.0.1" })).not.toBe(plan.packageHash);
    expect(retentionPlanHash({ ...plan, packageHash: "ignored" } as never)).toBe(plan.packageHash);
  });
  it("refuses a registry entry whose plan hash does not match its pin (never partially used)", () => {
    const plan = fixtureRetentionPlan();
    const tampered: RetentionPlan = { ...plan, tasks: plan.tasks.slice(1) };
    expect(() => createPlanResolver([tampered])).toThrow("retention_plan_hash_mismatch");
  });
  it("refuses a duplicate contentId, an empty task list, a delay below the policy minimum and a required extension", () => {
    const plan = fixtureRetentionPlan();
    expect(() => createPlanResolver([plan, plan])).toThrow("retention_plan_duplicate_content");
    expect(() => createPlanResolver([fixtureRetentionPlan({ tasks: [] })])).toThrow("retention_plan_tasks_required");
    const short = fixtureRetentionPlan({ tasks: [{ ...plan.tasks[0], delayDays: 6 }] });
    expect(() => createPlanResolver([short])).toThrow("retention_delay_below_policy_minimum");
    const extRequired = fixtureRetentionPlan({ tasks: [{ ...plan.tasks[2], required: true }] });
    expect(() => createPlanResolver([extRequired])).toThrow("retention_extension_must_be_optional");
  });
});

describe("the fixture resolver is test-only", () => {
  // Any module specifier that reaches the retention test fixtures (static import, re-export or dynamic import).
  const REACHES_FIXTURE = /["'][^"'\r\n]*(__tests__\/retention|retention\/fixtureResolver)[^"'\r\n]*["']/;
  it("no lib/, app/, components/ or scripts/ module imports the test fixture resolver", () => {
    const offenders = ["lib", "app", "components", "scripts"].flatMap((root) => walk(root))
      .filter((f) => REACHES_FIXTURE.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
  it("the scan is not vacuous: it detects an import of the fixture", () => {
    expect(REACHES_FIXTURE.test(`import { fixtureRetentionPlan } from "@/__tests__/retention/fixtureResolver";`)).toBe(true);
    expect(REACHES_FIXTURE.test(`const m = await import("../../__tests__/retention/fixtureResolver");`)).toBe(true);
    expect(REACHES_FIXTURE.test(`await import("./fixtureResolver");`)).toBe(false); // the unrelated content-bundle preview fixture
  });
});
