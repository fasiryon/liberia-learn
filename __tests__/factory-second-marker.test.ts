/**
 * Package Contract v2 step 3d (CoS ruling 4): AR-SECOND-MARKER enforced through the item flag and the A9 marking
 * manifest. Where the spec says secondMarkerRequired, every rubric item of that assessment carries the protected
 * marking flag { secondMarker: REQUIRED_QUALIFIED_HUMAN, autoPublish: false, tolerancePoints? } and is listed in the
 * teacher guide's "Second marker" section (the human-readable manifest). A flag on an auto-scored keyed item is
 * refused: a machine score never stands in for a qualified human. The flag is additive (absent, hashes unchanged).
 */
import { describe, expect, it } from "vitest";
import { hashScoringSpec } from "@/lib/assessment/v2/hash";
import { validateItem } from "@/lib/assessment/v2/validator";
import { sealBlueprint, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { validatePackagePlan } from "@/lib/content-factory/v2/packageContract";
import type { AssessmentItemV2, ProtectedScoringSpec } from "@/lib/assessment/v2/types";
import { buildItems } from "./assessment-v2/fixtures";
import { contractCompletePlan } from "./fixtures/factory/contractCompletePlan";
import { contractCompletePackage, g4Base, type FixtureOptions } from "./fixtures/factory/contractCompletePackage";

const plan = () => contractCompletePlan(g4Base());
const reseal = (b: UnitBlueprint, change: (body: Omit<UnitBlueprint, "contentHash">) => Omit<UnitBlueprint, "contentHash">) => { const { contentHash: _h, ...body } = b; return sealBlueprint(change(body)); };
const resourceOf = (b: UnitBlueprint, kind: string) => b.resources.find((r) => r.kind === kind)!.id;
/** The homework assessment requires a second marker (tolerance 1 point). */
const secondMarkerPlan = (tolerancePoints = 1) => { const p = plan(); return reseal(p, (body) => ({ ...body, packageRequirements: {
  sourceSpec: body.sources[0] as never, generationState: "SPEC_ONLY", demoOnly: true, humanApproved: false, mode: "TRADITIONAL_45", durationMinutes: 45,
  phases: [{ phase: "TEACH", minutes: 45, what: "fixture pacing" }], answerValidation: { keyedItemsMin: 1, solverFamilyMustDifferFromAuthor: true },
  assessments: [{ id: "homework", resourceId: resourceOf(p, "HOMEWORK"), items: 4, keyRequired: true, rubricRequired: true, onlineScoring: true, teacherObservationOnly: false,
    secondMarkerRequired: true, tolerancePoints }],
  safety: [], misconceptions: [], integrationRequirements: {}, standardsStatus: "UNREVIEWED_NOT_CLAIMED" } as never })); };
const reasoningItem = (b: UnitBlueprint) => `${resourceOf(b, "HOMEWORK")}-reasoning-item-1`;
const FLAG = { secondMarker: "REQUIRED_QUALIFIED_HUMAN" as const, autoPublish: false as const, tolerancePoints: 1 };
const flag = (kind: string, pick: (spec: ProtectedScoringSpec) => boolean, marking: object): FixtureOptions["editAssessment"] => (k, items, specs) =>
  k !== kind ? { items, specs } : { items, specs: specs.map((s) => pick(s) ? { ...s, marking } as ProtectedScoringSpec : s) };
const manifest = (itemIds: string[]): FixtureOptions["editDocument"] => (kind, sections) => kind !== "TEACHER_GUIDE" ? sections
  : [...sections, { heading: "Second marker", text: `A second qualified teacher marks these items independently before any mark is used: ${itemIds.join(", ")}. Differences above the tolerance go to reconciliation.` }];
const problems = async (b: UnitBlueprint, options: FixtureOptions) => (await contractCompletePackage(b, options)).check.problems;

describe("the marking flag on the protected scoring spec", () => {
  it("is additive: a spec without it hashes as before", () => {
    const { rubricSpec } = buildItems();
    expect(hashScoringSpec({ ...rubricSpec, marking: FLAG } as ProtectedScoringSpec)).not.toBe(hashScoringSpec(rubricSpec));
    const { marking: _none, ...plain } = rubricSpec as ProtectedScoringSpec & { marking?: unknown };
    expect(hashScoringSpec(plain as ProtectedScoringSpec)).toBe(hashScoringSpec(rubricSpec));
  });
  it("is valid only on human-scored items and never auto-publishes", () => {
    const { worked, rubricSpec, single, singleSpec } = buildItems();
    const issues = (item: AssessmentItemV2, spec: ProtectedScoringSpec) => validateItem(item, spec).issues.map((i) => i.code);
    expect(issues(worked, { ...rubricSpec, marking: FLAG } as ProtectedScoringSpec)).not.toContain("marking_invalid");
    expect(issues(worked, { ...rubricSpec, marking: { ...FLAG, autoPublish: true } } as never)).toContain("marking_invalid");
    expect(issues(single, { ...singleSpec, marking: FLAG } as ProtectedScoringSpec)).toContain("marking_on_auto_scored_item");
  });
});

describe("AR-SECOND-MARKER on the package", () => {
  it("the plain pre-check still refuses the declared flag (the runner defers it to this check; paid-path wiring is 3e)", () => {
    expect(validatePackagePlan(secondMarkerPlan()).problems).toContain("contract_requirement_unenforceable:secondMarker_item_flag:homework");
  });
  it("a required second marker with no item flag and no manifest entry is refused, by item", async () => {
    const b = secondMarkerPlan(), item = reasoningItem(b);
    expect(await problems(b, {})).toEqual([`second_marker_flag_missing:${item}`, `second_marker_manifest_missing:${item}`]);
  });
  it("flag plus manifest entry, with the declared tolerance, passes", async () => {
    const b = secondMarkerPlan();
    expect(await problems(b, { editAssessment: flag("HOMEWORK", (s) => s.key.kind === "RUBRIC", FLAG), editDocument: manifest([reasoningItem(b)]) })).toEqual([]);
  });
  it("a tolerance that differs from the declared one is refused", async () => {
    const b = secondMarkerPlan(), item = reasoningItem(b);
    expect(await problems(b, { editAssessment: flag("HOMEWORK", (s) => s.key.kind === "RUBRIC", { ...FLAG, tolerancePoints: 2 }), editDocument: manifest([item]) }))
      .toEqual([`second_marker_tolerance_mismatch:${item}:2!=1`]);
  });
  it("a flag on an auto-scored keyed item is refused (a machine score never stands in for the second human)", async () => {
    // Stronger than a post-check problem: the artifact itself is invalid, so the factory never produces it.
    const run = await contractCompletePackage(plan(), { editAssessment: flag("QUIZ", (s) => s.key.kind === "SINGLE_SELECT", FLAG) });
    expect(run.result.status).toBe("FAILED");
    expect(run.result.events.some((e) => e.status === "FAILED" && /assessment_marking_on_auto_scored_item:/.test(e.error ?? ""))).toBe(true);
    expect(run.check.status).toBe("REVISION_REQUIRED");
  });
});
