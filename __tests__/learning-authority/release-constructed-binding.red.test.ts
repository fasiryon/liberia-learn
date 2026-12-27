/**
 * Atlas Q4 bfd6cfe9 REVISE (12-04): release admission must resolve each constructed item's AUTHORITATIVE protected Assessment
 * V2 item + scoring spec and verify id/version/type/prompt and BOTH hashes against the stored bytes. Hash-shaped text or a
 * caller-supplied object is never authority. Without a resolver, constructed items are refused (fail closed).
 */
import { describe, expect, it } from "vitest";
import { GRADE4_MATH_ONTOLOGY_RELEASE, validateOntologyRelease, type CurriculumOntologyRelease, type GovernedConstructedItem, type ProtectedItemResolver } from "@/lib/learning-authority/governedGrade4Math";
import { buildItems } from "@/__tests__/assessment-v2/fixtures";

const { worked, rubricSpec } = buildItems();
const base = GRADE4_MATH_ONTOLOGY_RELEASE;
const b0 = base.bindings[0];
const ref: GovernedConstructedItem = { id: worked.itemId, version: worked.version, itemType: "WORKED_SOLUTION", context: "END_OF_LESSON_TRANSFER",
  prompt: worked.stimulus.prompt, maxChars: 600, optional: false, itemHash: worked.itemHash, scoringSpecHash: worked.scoringSpecHash };
const store: ProtectedItemResolver = (id, version) => (id === worked.itemId && version === worked.version ? { item: worked, spec: rubricSpec } : null);
const release = (items: GovernedConstructedItem[] = [ref]): CurriculumOntologyRelease => ({
  ...base, status: "PUBLISHED", reviewStatus: "APPROVED", constructedItems: items,
  evidencePolicies: [...base.evidencePolicies, { id: "ep-eol-transfer", version: "1.0.0", context: "END_OF_LESSON_TRANSFER", requiresServerScoring: false, requiresHumanActor: true }],
  bindings: [...base.bindings, ...items.map((i, n) => ({ ...b0, id: `bind-eol-${n}`, itemId: i.id, itemVersion: i.version, evidencePolicyId: "ep-eol-transfer" }))],
});

describe("authoritative binding", () => {
  it("an exact reference to the stored item + spec validates", () => {
    expect(() => validateOntologyRelease(release(), { resolveProtectedItem: store })).not.toThrow();
  });
  it("no resolver: constructed items are refused (fail closed)", () => {
    expect(() => validateOntologyRelease(release())).toThrow("ontology_constructed_item_unresolvable");
  });
  it("an unknown protected spec is refused, even with well-formed hashes", () => {
    const unknown = { ...ref, id: "i-unknown", itemHash: "1".repeat(64), scoringSpecHash: "2".repeat(64) };
    expect(() => validateOntologyRelease(release([unknown]), { resolveProtectedItem: store })).toThrow("ontology_constructed_item_unknown_spec");
  });
  it.each([
    ["item hash mismatch", { itemHash: "3".repeat(64) }],
    ["spec hash mismatch", { scoringSpecHash: "4".repeat(64) }],
    ["type mismatch (authoritative type is WORKED_SOLUTION)", { itemType: "SHORT_CONSTRUCTED" as const }],
    ["prompt differs from the stored stimulus", { prompt: "A different question." }],
  ])("%s is refused", (_l, over) => {
    expect(() => validateOntologyRelease(release([{ ...ref, ...over }]), { resolveProtectedItem: store })).toThrow("ontology_constructed_item_binding_mismatch");
  });
  it("a version mismatch resolves nothing (unknown) and is refused", () => {
    expect(() => validateOntologyRelease(release([{ ...ref, version: "9.9.9" }]), { resolveProtectedItem: store })).toThrow("ontology_constructed_item_unknown_spec");
  });
  it("a resolver returning tampered bytes (hash no longer matches its own content) is refused", () => {
    const tampered: ProtectedItemResolver = () => ({ item: { ...worked, stimulus: { ...worked.stimulus, context: "tampered" } }, spec: rubricSpec });
    expect(() => validateOntologyRelease(release(), { resolveProtectedItem: tampered })).toThrow("ontology_constructed_item_binding_mismatch");
  });
  it("a resolver returning a different item's spec is refused", () => {
    const { shortSpec } = buildItems();
    const wrongSpec: ProtectedItemResolver = () => ({ item: worked, spec: shortSpec });
    expect(() => validateOntologyRelease(release(), { resolveProtectedItem: wrongSpec })).toThrow("ontology_constructed_item_binding_mismatch");
  });
  it("existing releases without constructed items are unaffected (no resolver needed)", () => {
    expect(() => validateOntologyRelease({ ...base, status: "PUBLISHED", reviewStatus: "APPROVED" })).not.toThrow();
  });
});
