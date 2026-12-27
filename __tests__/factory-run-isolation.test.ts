/**
 * Atlas 12-20 on e475feff: "diagnose the overlapping-run discrepancy and prove isolation" before S′.
 * Diagnosis: the reference lesson fixture shared its scene objects across calls (a module-level cache returned by
 * reference), so editing one run's lesson edited the other run's lesson in flight. These cases prove (1) each
 * fixture call is independent and (2) runModelFactory runs overlapping in one process give byte-identical manifests,
 * completeness and live eligibility to the same runs done one after the other.
 * Scope: one Node process, mock transport, FIXTURE provenance, $0. Not a claim about two OS processes sharing a ledger.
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
type Item = { formativeKey: { expectedOptionId: string }; options: { id: string; feedback: string }[] };
type Lesson = { scenes: { id: string; interaction: { items?: Item[] } }[] };

async function run(edit?: (lesson: Lesson) => void) {
  const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
  const lesson = ar1ReferenceLessonCandidate() as unknown as Lesson;
  edit?.(lesson);
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "openai" : "anthropic"])) as never;
  return runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "grok", recordedAt: "2026-12-14T00:00:00.000Z",
    complete: mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: lesson as never, documents: ar1ReferenceDocuments(blueprint) }),
    budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: 8000 } });
}
const d2Item = (lesson: Lesson) => lesson.scenes.find((s) => s.id === "s6-guided-d2")!.interaction.items![0];
const copySuccess = (lesson: Lesson) => {
  const item = d2Item(lesson);
  const success = item.options.find((o) => o.id === item.formativeKey.expectedOptionId)!.feedback;
  item.options.find((o) => o.id !== item.formativeKey.expectedOptionId)!.feedback = success;
};
const summary = (r: Awaited<ReturnType<typeof run>>) => JSON.stringify({
  complete: r.packageCompleteness, live: r.liveEligible, manifest: r.packageAssembly.manifest, records: r.packageAssembly.records });

describe("factory run isolation (Atlas 12-20, before S′)", () => {
  it("each reference-lesson fixture call is an independent copy (editing one never edits another)", () => {
    const a = ar1ReferenceLessonCandidate() as unknown as Lesson, b = ar1ReferenceLessonCandidate() as unknown as Lesson;
    const before = JSON.stringify(b);
    copySuccess(a);
    expect(JSON.stringify(b)).toBe(before);
    expect(JSON.stringify(ar1ReferenceLessonCandidate())).toBe(before);
  });
  it("overlapping runs (reference + edited) match the same runs done one after the other, byte for byte", async () => {
    const [refC, editC] = await Promise.all([run(), run(copySuccess)]);
    const refS = await run();
    const editS = await run(copySuccess);
    expect(refC.packageCompleteness.packageComplete).toBe(true);
    expect(editC.packageCompleteness.packageComplete).toBe(false);
    expect(summary(refC)).toBe(summary(refS));
    expect(summary(editC)).toBe(summary(editS));
  });
  it("three overlapping identical runs are identical to each other and to a sequential run", async () => {
    const runs = await Promise.all([run(), run(), run()]);
    const seq = summary(await run());
    for (const r of runs) expect(summary(r)).toBe(seq);
  });
});
