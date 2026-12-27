/**
 * Owner directive 12-20 / T2 12-18 (ownEvidence REFER): a lesson that fails its own completeness through the REAL
 * production path (runModelFactory, mock transport, FIXTURE, $0) leaves nothing COMPLETE, no live eligibility and a
 * manifest whose per-resource evidence is exactly the recorded verdict. The failing element is the T2 retry ruling's
 * own: D2's guided response loses its specific correction for one wrong option (hints and onStruggle still present).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { ar1ReferenceLessonCandidate } from "./fixtures/factory/reference/ar1ReferenceLesson";
import { ar1ReferenceDocuments } from "./fixtures/factory/reference/ar1ReferenceDocuments";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const LESSON = "g4-frac-obj4-lesson";
type Scene = { id: string; hints?: string[]; feedback?: { onStruggle?: string }; interaction: { kind: string; items?: { formativeKey: { expectedOptionId: string }; options: { id: string; feedback: string }[] }[] } };

async function run(edit?: (lesson: { scenes: Scene[] }) => void) {
  const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
  const lesson = ar1ReferenceLessonCandidate() as unknown as { scenes: Scene[] };
  edit?.(lesson);
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  return runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-14T00:00:00.000Z",
    complete: mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: lesson as never, documents: ar1ReferenceDocuments(blueprint) }),
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
}
/** D2's guided response: one wrong option's correction replaced by the success text (non-specific correction). */
const copySuccessIntoWrongOption = (lesson: { scenes: Scene[] }) => {
  const d2 = lesson.scenes.find((s) => s.id === "s6-guided-d2")!;
  expect(d2, "reference lesson has the D2 guided response").toBeTruthy();
  expect(d2.hints?.length).toBeGreaterThan(0);
  expect(d2.feedback?.onStruggle).toBeTruthy();
  const item = d2.interaction.items![0];
  const success = item.options.find((o) => o.id === item.formativeKey.expectedOptionId)!.feedback;
  item.options.find((o) => o.id !== item.formativeKey.expectedOptionId)!.feedback = success;
};

describe("lesson REFER through the production path: nothing COMPLETE, not live-eligible, ownEvidence = verdict", async () => {
  // Sequential for readability. The earlier overlapping-run discrepancy was fixture aliasing, now fixed (factory-run-isolation).
  const reference = await run();
  const refused = await run(copySuccessIntoWrongOption);
  it("control: the untouched reference package is complete and its lesson COMPLETE in the manifest", () => {
    expect(reference.packageCompleteness.packageComplete).toBe(true);
    expect(reference.packageAssembly.manifest.resources.find((r) => r.id === LESSON)?.outcome).toBe("COMPLETE");
  });
  it("a non-specific correction withholds D2 credit: lesson not complete, with the method code", () => {
    const lesson = refused.packageCompleteness.resources[LESSON];
    expect(refused.packageCompleteness.packageComplete).toBe(false);
    expect(lesson?.complete).toBe(false);
    expect(lesson?.codes).toContain("EMPTY_REQUIRED:REJECT"); // the per-method guided minimum (C7)
  });
  it("no resource is COMPLETE, no live eligibility, and the assembly is not reported BOUND-and-eligible", () => {
    expect(refused.packageAssembly.manifest.resources.filter((r) => r.outcome === "COMPLETE")).toEqual([]);
    expect(refused.liveEligible).toBe(false);
  });
  it("ownEvidence is the recorded verdict: every resource the verdict calls incomplete is not COMPLETE in the manifest", () => {
    for (const [id, evidence] of Object.entries(refused.packageCompleteness.resources)) {
      const outcome = refused.packageAssembly.manifest.resources.find((r) => r.id === id)?.outcome;
      if (evidence && !evidence.complete) expect(outcome, id).not.toBe("COMPLETE");
    }
  });
});
