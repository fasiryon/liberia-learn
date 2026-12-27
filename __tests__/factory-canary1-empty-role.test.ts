/**
 * Permanent $0 regression for the FIRST PAID CANARY (canary-1, 2026-12-14, A 89842258).
 * Real failure: CURRICULUM_ARCHITECT has no planned resources in AR1 v11, but the model was still called, invented 11
 * plan-metadata resources twice (unrecognized_keys role/objectiveIds/dependsOn/audience, then scaffold), and the run FAILED.
 * The two real provider responses are replayed verbatim from the retained evidence; every other role uses the existing fixtures.
 * C1: a role with no planned resources makes NO provider call. Validation is not relaxed.
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_AUTHORED } from "./fixtures/factory/ar1MockAuthored";
import { AR1_SIGNAL, ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const REAL = JSON.parse(readFileSync("__tests__/fixtures/factory/canary1-architect-responses.json", "utf8")) as { responses: string[] };

async function run() {
  const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
  const fixture = mockProviders(blueprint, { authored: AR1_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(),
    teacherGuideExtra: `Misconception ${AR1_SIGNAL} (structural mock): ask how many equal groups there are before naming the fraction.` });
  const keys: string[] = [];
  let replay = 0;
  const complete = (async (req: { aiUsage?: { promptKey?: string } }) => {
    const key = req.aiUsage?.promptKey ?? "";
    keys.push(key);
    if (key === "factory.v2.curriculum_architect") {
      const content = REAL.responses[Math.min(replay++, REAL.responses.length - 1)];
      return { content, model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 6600, outputTokens: 900, estimatedCostUSD: 0.0015, latencyMs: 1 };
    }
    return (fixture as (r: unknown) => Promise<unknown>)(req);
  }) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-14T09:13:37.000Z",
    complete, budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
  return { blueprint, proof, keys };
}

describe("canary-1 regression: empty-role dispatch (C1)", () => {
  it("the AR1 v11 blueprint plans no resources for CURRICULUM_ARCHITECT (the real precondition)", async () => {
    const { blueprint } = await run();
    expect(blueprint.resources.filter((r) => r.role === "CURRICULUM_ARCHITECT")).toEqual([]);
  });

  it("makes NO provider call for a role with no planned resources, so the real canary responses can never be requested", async () => {
    const { proof, keys } = await run();
    expect(keys.filter((k) => k === "factory.v2.curriculum_architect")).toEqual([]);
    const failedArchitect = proof.result.events.filter((e) => e.role === "CURRICULUM_ARCHITECT" && e.error);
    expect(failedArchitect).toEqual([]);
  });

  it("does not relax validation: the replayed real response is still refused if a planned role returns it", async () => {
    const { parseResourceDraft } = await import("@/lib/content-factory/v2/quality");
    const first = JSON.parse(REAL.responses[0]).resources[0];
    expect(() => parseResourceDraft(first)).toThrow(/unrecognized_keys|Unrecognized key/);
  });
});
