/**
 * Governed misconceptions for the authoring context (CoS routing 2026-11-18 item 3).
 *
 * A thin projection of the EXISTING per-release misconception policy registry (lib/learning-state/misconceptionPolicy.ts);
 * it adds no catalogue of its own. A signal reaches the author only when:
 *   - a validated policy is registered for the release's exact id AND deterministic identity, and
 *   - at least one of the signal's mapped items is bound (in that release) to a lesson or prerequisite concept.
 * A signal on a prerequisite concept is kept and marked PREREQUISITE: it is what an opening retrieval check must catch.
 *
 * Answer isolation: the author sees the signal id, category code, label and concept ids only. Item ids, item versions,
 * binding ids and the selected-answer index never leave this function, because together they identify the distractor
 * that expresses the misconception.
 */
import { deterministicReleaseIdentity, type CurriculumOntologyRelease } from "@/lib/learning-authority/governedGrade4Math";
import { misconceptionPolicyFor, type MisconceptionPolicy } from "@/lib/learning-state/misconceptionPolicy";

export type AuthoringMisconception = Readonly<{
  signalId: string;
  categoryCode: string;
  /** Teacher/reviewer wording from the governed policy (never the learner label). */
  label: string;
  conceptIds: readonly string[];
  /** LESSON when any mapped concept is a lesson concept; PREREQUISITE when only prerequisite concepts are mapped. */
  scope: "LESSON" | "PREREQUISITE";
  policyId: string;
  policyVersion: string;
}>;

type PolicyLookup = (ontologyReleaseId: string, ontologyReleaseIdentity: string) => MisconceptionPolicy | null;

export function authoringMisconceptionsFor(
  release: CurriculumOntologyRelease,
  concepts: Readonly<{ lesson: ReadonlySet<string>; prerequisite?: ReadonlySet<string> }>,
  policyFor: PolicyLookup = misconceptionPolicyFor,
): readonly AuthoringMisconception[] {
  const policy = policyFor(release.id, deterministicReleaseIdentity(release));
  if (!policy) return [];
  const conceptByBinding = new Map(release.bindings.map((binding) => [binding.id, binding] as const));
  const entries: AuthoringMisconception[] = [];
  for (const definition of policy.definitions) {
    const mapped = new Set<string>();
    for (const mapping of policy.mappings) {
      if (mapping.signalId !== definition.id) continue;
      const binding = conceptByBinding.get(mapping.bindingId);
      // A mapping must point at the same item/version the release binds; anything else is ignored, never trusted.
      if (!binding || binding.itemId !== mapping.itemId || binding.itemVersion !== mapping.itemVersion) continue;
      if (concepts.lesson.has(binding.conceptId) || concepts.prerequisite?.has(binding.conceptId)) mapped.add(binding.conceptId);
    }
    if (mapped.size === 0) continue;
    const scope = [...mapped].some((id) => concepts.lesson.has(id)) ? "LESSON" as const : "PREREQUISITE" as const;
    entries.push(Object.freeze({
      signalId: definition.id, categoryCode: definition.categoryCode, label: definition.label,
      conceptIds: Object.freeze([...mapped].sort()), scope, policyId: policy.id, policyVersion: policy.version,
    }));
  }
  return Object.freeze(entries.sort((a, b) => a.signalId.localeCompare(b.signalId)));
}

/** The brief projection: what the lesson-writing step may read (no policy bookkeeping). */
export function briefMisconceptions(entries: readonly AuthoringMisconception[]) {
  return entries.map(({ signalId, categoryCode, label, conceptIds, scope }) => ({ signalId, categoryCode, label, conceptIds: [...conceptIds], scope }));
}
