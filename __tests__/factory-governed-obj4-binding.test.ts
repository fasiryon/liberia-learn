/**
 * Owner 2026-11-19: exact code + test evidence of how obj4 resolves to its governed concept under release 2026.1, with
 * negative tests for a wrong objective, a wrong concept and a wrong release identity.
 *
 * Resolution path (lib/curriculum/v2/authoringContext.ts:105-121):
 *   1. obj4 must be an MOE structured-source objective, bindable, and in exactly one unit of the template cell
 *      cell-g4-math-v1 (objective_unknown / objective_not_in_cell / objective_ambiguous_unit / objective_topic_mismatch);
 *   2. its concepts come ONLY from explicit governed links in that cell: the cell objective's conceptIds
 *      (lib/learning-authority/cells/grade4Math.ts:104) and the MOE_OBJECTIVE concept link (grade4Math.ts:177);
 *   3. every linked concept must exist in the release lr-moe-g4-math-fractions-2026.1 (concept_not_in_release);
 *   4. the release identity is deterministicReleaseIdentity(release), which the reviewed-order registry pins.
 * So the obj4 -> g4-fractions-equal-parts link is CELL-governed, checked against the release; it is not a field of the
 * release object itself (as the AU-3R1 reviewer observed).
 */
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildAuthoringContext, loadStructuredSource } from "@/lib/curriculum/v2/authoringContext";
import { GRADE4_MATH_ONTOLOGY_RELEASE, deterministicReleaseIdentity } from "@/lib/learning-authority/governedGrade4Math";
import { GRADE4_MATH_TEMPLATE_CELL } from "@/lib/learning-authority/cells/grade4Math";
import { loadReviewedOrderRegistry, verifyAuthorityChain } from "@/lib/content-factory/v2/reviewedOrders";
import { templateCellBindingIdentity } from "@/lib/content-factory/v2/governedOrder";

const OBJ4 = "moe-math-g4-s1-p3-number-theory-and-fraction-obj4";
const EQUAL_PARTS = "g4-fractions-equal-parts";
const PINNED_IDENTITY = "de256495ec6f72fe8160179331c7f891d0574a2087a21163fbe28b93f9d88540";
const ctx = (overrides: { objectiveIds?: string[]; cell?: unknown; release?: unknown; grade?: number } = {}) => buildAuthoringContext({
  objectiveIds: overrides.objectiveIds ?? [OBJ4], grade: overrides.grade ?? 4, subject: "MATH", source: loadStructuredSource(),
  cell: (overrides.cell ?? GRADE4_MATH_TEMPLATE_CELL) as typeof GRADE4_MATH_TEMPLATE_CELL, release: (overrides.release ?? GRADE4_MATH_ONTOLOGY_RELEASE) as typeof GRADE4_MATH_ONTOLOGY_RELEASE });

describe("obj4 resolves to g4-fractions-equal-parts under release 2026.1", () => {
  it("resolves the statement, the single concept, no prerequisites, the release identity and the cell", () => {
    const c = ctx();
    // The statement comes from the ACTIVE MOE source (the synthetic fixture in the sandbox); the real wording is asserted
    // only where the real file is the active source.
    const active = (loadStructuredSource() as unknown as { items: { id: string; text: string }[] }).items.find((i) => i.id === OBJ4)!.text.trim();
    expect(c.objectives).toEqual([expect.objectContaining({ id: OBJ4, statement: active, conceptIds: [EQUAL_PARTS] })]);
    if (existsSync("curriculum/structured/moe-structured-v1.json") && !process.env.MOE_STRUCTURED_PATH) expect(active).toBe("Find parts of a set.");
    expect(c.prerequisiteConceptIds).toEqual([]);
    expect(c.release).toEqual({ id: "lr-moe-g4-math-fractions-2026.1", version: "2026.1", identity: PINNED_IDENTITY });
    expect(c.cell).toMatchObject({ id: "cell-g4-math-v1" });
  });
  it("the link is cell-governed (both the cell objective and the MOE_OBJECTIVE concept link), and the concept is in the release", () => {
    const unit = GRADE4_MATH_TEMPLATE_CELL.units.find((u) => u.objectives.some((o) => o.moeItemId === OBJ4))!;
    expect(unit.objectives.find((o) => o.moeItemId === OBJ4)!.conceptIds).toEqual([EQUAL_PARTS]);
    expect(GRADE4_MATH_TEMPLATE_CELL.conceptLinks.filter((l) => l.moeObjectiveIds.includes(OBJ4)).map((l) => [l.conceptId, l.basis])).toEqual([[EQUAL_PARTS, "MOE_OBJECTIVE"]]);
    expect(GRADE4_MATH_ONTOLOGY_RELEASE.concepts.map((c) => c.id)).toContain(EQUAL_PARTS);
  });
  it("the reviewed-order registry pins exactly this identity", () => {
    expect(deterministicReleaseIdentity(GRADE4_MATH_ONTOLOGY_RELEASE)).toBe(PINNED_IDENTITY);
    expect(loadReviewedOrderRegistry().orders[0].releaseIdentity).toBe(PINNED_IDENTITY);
  });
});

describe("negative: wrong objective, wrong concept, wrong release identity are rejected", () => {
  it("wrong objective: unknown id, an activity row, and an objective outside the cell are refused", () => {
    expect(() => ctx({ objectiveIds: ["moe-math-g4-s1-p3-number-theory-and-fraction-obj99"] })).toThrow(/objective_unknown/);
    expect(() => ctx({ objectiveIds: ["moe-math-g4-s1-p3-number-theory-and-fraction-act1"] })).toThrow(/objective_not_an_objective|objective_not_bindable|objective_unknown/);
    const cell = structuredClone(GRADE4_MATH_TEMPLATE_CELL) as any;
    for (const u of cell.units) u.objectives = u.objectives.filter((o: any) => o.moeItemId !== OBJ4);
    expect(() => ctx({ cell })).toThrow(/objective_not_in_cell/);
  });
  it("wrong concept: a cell link to a concept the release does not contain is refused", () => {
    const cell = structuredClone(GRADE4_MATH_TEMPLATE_CELL) as any;
    for (const u of cell.units) for (const o of u.objectives) if (o.moeItemId === OBJ4) o.conceptIds = ["g4-fractions-invented"];
    expect(() => ctx({ cell })).toThrow(/concept_not_in_release/);
  });
  it("wrong concept: a release without equal-parts is refused, and any release change moves the identity off the pin", () => {
    const release = structuredClone(GRADE4_MATH_ONTOLOGY_RELEASE) as any;
    release.concepts = release.concepts.filter((c: any) => c.id !== EQUAL_PARTS);
    // Refused first by the release's own integrity check (its bindings reference the concept), else by the context builder.
    expect(() => ctx({ release })).toThrow(/ontology_binding_unknown_concept|concept_not_in_release/);
    const relabelled = structuredClone(GRADE4_MATH_ONTOLOGY_RELEASE) as any;
    relabelled.concepts.find((c: any) => c.id === EQUAL_PARTS).label = "Something else";
    expect(deterministicReleaseIdentity(relabelled)).not.toBe(PINNED_IDENTITY);
    expect(ctx({ release: relabelled }).release.identity).not.toBe(PINNED_IDENTITY);
  });
  it("wrong release: a release for another grade is refused", () => {
    const release = { ...structuredClone(GRADE4_MATH_ONTOLOGY_RELEASE), grade: 5 };
    expect(() => ctx({ release })).toThrow(/release_scope_mismatch/);
  });
});

describe("decision 4: the pinned chain release 2026.1 -> cell-g4-math-v1 -> obj4 -> g4-fractions-equal-parts", () => {
  const entry = () => structuredClone(loadReviewedOrderRegistry().orders[0]);
  const check = (cell: unknown, release: unknown = GRADE4_MATH_ONTOLOGY_RELEASE, e = entry()) =>
    verifyAuthorityChain(e, cell as typeof GRADE4_MATH_TEMPLATE_CELL, ctx({ cell, release }));
  it("the committed pins hold: cell identity, its own review state (UNREVIEWED, reported as-is) and the concept mapping", () => {
    expect(entry().templateCell).toEqual({ id: "cell-g4-math-v1", version: GRADE4_MATH_TEMPLATE_CELL.version, bindingIdentity: templateCellBindingIdentity(GRADE4_MATH_TEMPLATE_CELL), reviewState: "UNREVIEWED" });
    expect(GRADE4_MATH_TEMPLATE_CELL.releaseId).toBe("lr-moe-g4-math-fractions-2026.1");
    expect(() => check(GRADE4_MATH_TEMPLATE_CELL)).not.toThrow();
  });
  it("a cell edit to any mapping changes the identity and fails", () => {
    const cell = structuredClone(GRADE4_MATH_TEMPLATE_CELL) as any;
    cell.conceptLinks = cell.conceptLinks.filter((l: any) => !(l.conceptId === EQUAL_PARTS && l.moeObjectiveIds.includes(OBJ4)));
    expect(() => check(cell)).toThrow("template_cell_identity_mismatch");
  });
  it("obj4 moved to another unit fails (identity), even before any concept changes", () => {
    const cell = structuredClone(GRADE4_MATH_TEMPLATE_CELL) as any;
    const from = cell.units.find((u: any) => u.objectives.some((o: any) => o.moeItemId === OBJ4));
    const to = cell.units.find((u: any) => u !== from);
    to.objectives.push(from.objectives.find((o: any) => o.moeItemId === OBJ4));
    from.objectives = from.objectives.filter((o: any) => o.moeItemId !== OBJ4);
    expect(templateCellBindingIdentity(cell)).not.toBe(entry().templateCell.bindingIdentity);
    expect(() => check(cell)).toThrow(/template_cell_identity_mismatch|objective_topic_mismatch/);
  });
  it("obj4 relinked to another released concept fails, even if someone re-pins the cell identity", () => {
    const cell = structuredClone(GRADE4_MATH_TEMPLATE_CELL) as any;
    for (const u of cell.units) for (const o of u.objectives) if (o.moeItemId === OBJ4) o.conceptIds = ["g4-fractions-equivalence"];
    for (const l of cell.conceptLinks) if (l.moeObjectiveIds.includes(OBJ4)) l.conceptId = "g4-fractions-equivalence";
    expect(() => check(cell)).toThrow("template_cell_identity_mismatch");
    const repinned = { ...entry(), templateCell: { ...entry().templateCell, bindingIdentity: templateCellBindingIdentity(cell) } };
    expect(() => check(cell, GRADE4_MATH_ONTOLOGY_RELEASE, repinned)).toThrow(`objective_concept_mismatch:${OBJ4}`);
  });
  it("a release edit fails (the context identity leaves the pin)", () => {
    const release = structuredClone(GRADE4_MATH_ONTOLOGY_RELEASE) as any;
    release.concepts.find((c: any) => c.id === EQUAL_PARTS).label = "Edited";
    expect(() => check(GRADE4_MATH_TEMPLATE_CELL, release)).toThrow("context_release_identity_mismatch");
  });
  it("a cell bound to another release, a changed cell version, a changed review state, and an incomplete concept pin all fail", () => {
    expect(() => check({ ...GRADE4_MATH_TEMPLATE_CELL, releaseId: "lr-moe-g4-math-fractions-2026.2" })).toThrow("template_cell_release_mismatch");
    expect(() => check({ ...GRADE4_MATH_TEMPLATE_CELL, version: "9.9.9" })).toThrow("template_cell_version_mismatch");
    expect(() => check({ ...GRADE4_MATH_TEMPLATE_CELL, authority: { ...GRADE4_MATH_TEMPLATE_CELL.authority, liberiaLearnReviewState: "REVIEWED" } })).toThrow(/template_cell_identity_mismatch|template_cell_review_state_mismatch/);
    expect(() => verifyAuthorityChain({ ...entry(), objectiveConcepts: {} }, GRADE4_MATH_TEMPLATE_CELL, ctx())).toThrow("objective_concepts_pin_incomplete");
  });
});
