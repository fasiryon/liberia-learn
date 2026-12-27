/**
 * Q4 (a1) slice 1, items 1-2 (Atlas 12-03 ACCEPTED scoped with binding requirements): an optional
 * release.constructedItems list for END_OF_LESSON transfer/extension, reusing the Assessment V2 item types/hashes.
 *  - identity: omitted and empty are identical to today (G4 stays de256495...); every populated field/spec ref changes it;
 *  - validation: ids unique across items + constructedItems; bounds; hash format; no dangling or ambiguous bindings;
 *    evidence policy context must match; extension must be optional, transfer required;
 *  - inventory: a bound constructed item becomes an END_OF_LESSON activity (deliverable) but is NOT a standalone
 *    orchestrator candidate; evidence admission stays refused (item 3 -> GAM).
 *  - delivery projection: a handoff ref to a constructed item yields a TextItemRef with no hash/spec/rubric.
 */
import { describe, expect, it } from "vitest";
import { GRADE4_MATH_ONTOLOGY_RELEASE, deterministicReleaseIdentity, validateOntologyRelease, type CurriculumOntologyRelease, type GovernedConstructedItem } from "@/lib/learning-authority/governedGrade4Math";
import { buildGovernedCellInventory } from "@/lib/learning-authority/governedInventory";
import { GRADE4_MATH_TEMPLATE_CELL } from "@/lib/learning-authority/cells/grade4Math";
import { inventoryCandidateIds } from "@/lib/learning-authority/governedInventoryRuntime";
import { projectHandoffItem } from "@/lib/lessons/lessonExperienceDelivery";
import { buildItems } from "@/__tests__/assessment-v2/fixtures";
import type { ProtectedItemResolver } from "@/lib/learning-authority/governedGrade4Math";

const G4_IDENTITY = "de256495ec6f72fe8160179331c7f891d0574a2087a21163fbe28b93f9d88540";
const base = GRADE4_MATH_ONTOLOGY_RELEASE;
const b0 = base.bindings[0];
// Atlas Q4 binding (12-06): constructed items reference REAL sealed Assessment V2 items/specs, resolved authoritatively.
const fx = buildItems();
const transfer: GovernedConstructedItem = {
  id: fx.worked.itemId, version: fx.worked.version, itemType: "WORKED_SOLUTION", context: "END_OF_LESSON_TRANSFER",
  prompt: fx.worked.stimulus.prompt, maxChars: 600, optional: false, itemHash: fx.worked.itemHash, scoringSpecHash: fx.worked.scoringSpecHash,
};
const extension: GovernedConstructedItem = { id: fx.short.itemId, version: fx.short.version, itemType: "SHORT_CONSTRUCTED", context: "END_OF_LESSON_EXTENSION",
  prompt: fx.short.stimulus.prompt, maxChars: 600, optional: true, itemHash: fx.short.itemHash, scoringSpecHash: fx.short.scoringSpecHash };
const store: ProtectedItemResolver = (id, version) =>
  id === fx.worked.itemId && version === fx.worked.version ? { item: fx.worked, spec: fx.rubricSpec }
  : id === fx.short.itemId && version === fx.short.version ? { item: fx.short, spec: fx.shortSpec } : null;
const OPTS = { resolveProtectedItem: store };
const policy = (context: "END_OF_LESSON_TRANSFER" | "END_OF_LESSON_EXTENSION") => ({ id: `ep-${context.toLowerCase()}`, version: "1.0.0", context, requiresServerScoring: false, requiresHumanActor: true });
const withConstructed = (over: Partial<CurriculumOntologyRelease> = {}): CurriculumOntologyRelease => ({
  ...base,
  constructedItems: [transfer, extension],
  evidencePolicies: [...base.evidencePolicies, policy("END_OF_LESSON_TRANSFER"), policy("END_OF_LESSON_EXTENSION")],
  bindings: [...base.bindings,
    { ...b0, id: "bind-eol-transfer", itemId: transfer.id, itemVersion: transfer.version, evidencePolicyId: "ep-end_of_lesson_transfer" },
    { ...b0, id: "bind-eol-extension", itemId: extension.id, itemVersion: extension.version, evidencePolicyId: "ep-end_of_lesson_extension" }],
  ...over,
});

describe("identity", () => {
  it("omitted and empty constructedItems are identical to the current G4 identity", () => {
    expect(deterministicReleaseIdentity(base)).toBe(G4_IDENTITY);
    expect(deterministicReleaseIdentity({ ...base, constructedItems: [] })).toBe(G4_IDENTITY);
  });
  it("populated constructedItems change the identity, and so does every field and spec reference", () => {
    const id = deterministicReleaseIdentity(withConstructed());
    expect(id).not.toBe(G4_IDENTITY);
    for (const change of [{ prompt: "x" }, { maxChars: 601 }, { optional: true }, { itemHash: "9".repeat(64) }, { scoringSpecHash: "8".repeat(64) }, { version: "1.0.1" }]) {
      expect(deterministicReleaseIdentity(withConstructed({ constructedItems: [{ ...transfer, ...change }, extension] })), JSON.stringify(change)).not.toBe(id);
    }
  });
});

describe("validation", () => {
  const valid = () => withConstructed({ status: "PUBLISHED", reviewStatus: "APPROVED" });
  it("a well-formed release with bound constructed items validates", () => {
    expect(() => validateOntologyRelease(valid(), OPTS)).not.toThrow();
  });
  it.each([
    ["id collides with a choice item", { constructedItems: [{ ...transfer, id: base.items[0].id, version: base.items[0].version }, extension] }, "ontology_item_id_duplicate"],
    ["duplicate constructed id", { constructedItems: [transfer, { ...extension, id: transfer.id }] }, "ontology_item_id_duplicate"],
    ["maxChars out of bounds", { constructedItems: [{ ...transfer, maxChars: 0 }, extension] }, "ontology_constructed_item_invalid"],
    ["maxChars above 4000", { constructedItems: [{ ...transfer, maxChars: 4001 }, extension] }, "ontology_constructed_item_invalid"],
    ["bad spec hash", { constructedItems: [{ ...transfer, scoringSpecHash: "sha256:abc" }, extension] }, "ontology_constructed_item_invalid"],
    ["required extension", { constructedItems: [transfer, { ...extension, optional: false }] }, "ontology_constructed_item_invalid"],
    ["optional transfer", { constructedItems: [{ ...transfer, optional: true }, extension] }, "ontology_constructed_item_invalid"],
    ["unsupported item type", { constructedItems: [{ ...transfer, itemType: "SINGLE_SELECT" as never }, extension] }, "ontology_constructed_item_invalid"],
  ])("refuses: %s", (_l, over, code) => {
    expect(() => validateOntologyRelease({ ...valid(), ...(over as Partial<CurriculumOntologyRelease>) }, OPTS)).toThrow(code);
  });
  it("a binding to a constructed item that does not exist (dangling) is refused", () => {
    const r = valid();
    expect(() => validateOntologyRelease({ ...r, constructedItems: [extension] }, OPTS)).toThrow("ontology_binding_unknown_item");
  });
  it("a binding whose evidence policy context does not match the constructed item is refused", () => {
    const r = valid();
    expect(() => validateOntologyRelease({ ...r, bindings: r.bindings.map((b) => (b.id === "bind-eol-transfer" ? { ...b, evidencePolicyId: "ep-end_of_lesson_extension" } : b)) }, OPTS)).toThrow("ontology_binding_context_mismatch");
  });
});

describe("inventory and orchestrator", () => {
  it("bound constructed items become END_OF_LESSON activities but never standalone orchestrator candidates", () => {
    const release = withConstructed({ status: "PUBLISHED", reviewStatus: "APPROVED" });
    const cell = { ...GRADE4_MATH_TEMPLATE_CELL, releaseIdentity: deterministicReleaseIdentity(release) } as never;
    let inventory;
    try { inventory = buildGovernedCellInventory(cell, release, OPTS); } catch (e) { throw new Error(`inventory build failed: ${(e as Error).message}`); }
    expect(inventory.activities.some((a) => a.activityId === transfer.id && a.evidenceType === "END_OF_LESSON_TRANSFER")).toBe(true);
    expect(inventoryCandidateIds(inventory).some((c) => c.includes("end_of_lesson"))).toBe(false);
  });
});

describe("delivery projection", () => {
  it("a handoff ref to a constructed item yields a TextItemRef with no hash, spec or rubric", () => {
    const ref = projectHandoffItem(withConstructed(), { itemId: transfer.id, itemVersion: transfer.version });
    expect(ref).toEqual({ itemId: transfer.id, itemVersion: transfer.version, prompt: transfer.prompt, responseKind: "TEXT", maxChars: 600, optional: false, phase: "END_OF_LESSON" });
    expect(JSON.stringify(ref)).not.toMatch(/Hash|spec|rubric/i);
  });
  it("a choice ref is unchanged (prompt + options only)", () => {
    const item = base.items[0];
    expect(projectHandoffItem(base, { itemId: item.id, itemVersion: item.version })).toEqual({ itemId: item.id, itemVersion: item.version, prompt: item.prompt, options: [...item.options] });
  });
  it("an unknown or version-mismatched ref is refused (null)", () => {
    expect(projectHandoffItem(withConstructed(), { itemId: transfer.id, itemVersion: "9.9.9" })).toBeNull();
    expect(projectHandoffItem(base, { itemId: "nope", itemVersion: "1.0.0" })).toBeNull();
  });
});
