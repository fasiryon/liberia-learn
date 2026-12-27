import {
  GRADE4_MATH_ONTOLOGY_RELEASE,
  deterministicReleaseIdentity,
} from "@/lib/learning-authority/governedGrade4Math";

export const MISCONCEPTION_SIGNAL_POLICY_VERSION = "misconception-signal-policy/1.0.0" as const;

export const GRADE4_MATH_MISCONCEPTION_POLICY = Object.freeze({
  id: "liberialearn-g4-math-misconception-signals",
  version: MISCONCEPTION_SIGNAL_POLICY_VERSION,
  authority: "LIBERIALEARN_GOVERNED_EDUCATIONAL_POLICY" as const,
  ontologyReleaseId: GRADE4_MATH_ONTOLOGY_RELEASE.id,
  ontologyReleaseIdentity: deterministicReleaseIdentity(GRADE4_MATH_ONTOLOGY_RELEASE),
  definitions: Object.freeze([
    Object.freeze({
      id: "g4-fractions-numerator-denominator-reversal",
      categoryCode: "fraction_numerator_denominator_reversal",
      label: "May reverse the numerator and denominator when naming a fraction",
    }),
  ]),
  mappings: Object.freeze([
    Object.freeze({
      bindingId: "g4-frac-bind-equal-parts-v1",
      itemId: "g4-frac-diagnostic-equal-parts",
      itemVersion: "1.0.0",
      selectedAnswerIndex: 3,
      signalId: "g4-fractions-numerator-denominator-reversal",
    }),
  ]),
});

/** A governed misconception policy for exactly one ontology release (release id + deterministic identity). */
export type MisconceptionPolicy = Readonly<{
  id: string;
  version: typeof MISCONCEPTION_SIGNAL_POLICY_VERSION;
  authority: "LIBERIALEARN_GOVERNED_EDUCATIONAL_POLICY";
  ontologyReleaseId: string;
  ontologyReleaseIdentity: string;
  /**
   * label: teacher/reviewer wording (U4). learnerLabel: optional reviewed learner-facing wording (U3); when absent the
   * learner view shows a neutral prompt, never the teacher label. Learner wording is content and goes to academic review.
   */
  definitions: readonly Readonly<{ id: string; categoryCode: string; label: string; learnerLabel?: string }>[];
  mappings: readonly Readonly<{ bindingId: string; itemId: string; itemVersion: string; selectedAnswerIndex: number; signalId: string }>[];
}>;
type SignalQuery = { ontologyReleaseId: string; ontologyReleaseIdentity: string; bindingId: string; itemId: string; itemVersion: string; selectedAnswerIndex: number };

const text = (value: unknown) => typeof value === "string" && value.length > 0;
function validateMisconceptionPolicy(policy: MisconceptionPolicy): void {
  const fail = (why: string): never => { throw new Error(`misconception_policy_invalid: ${policy?.id ?? "?"}: ${why}`); };
  if (!policy || !text(policy.id) || policy.version !== MISCONCEPTION_SIGNAL_POLICY_VERSION || policy.authority !== "LIBERIALEARN_GOVERNED_EDUCATIONAL_POLICY") fail("identity");
  if (!text(policy.ontologyReleaseId) || !/^[a-f0-9]{64}$/.test(policy.ontologyReleaseIdentity)) fail("release binding");
  if (!Array.isArray(policy.definitions) || policy.definitions.length === 0) fail("no definitions");
  const signals = new Set<string>();
  for (const d of policy.definitions) {
    if (!text(d.id) || !text(d.categoryCode) || !text(d.label) || signals.has(d.id)) fail(`definition ${d?.id}`);
    if (d.learnerLabel !== undefined && !text(d.learnerLabel)) fail(`definition ${d.id} learnerLabel`);
    signals.add(d.id);
  }
  if (!Array.isArray(policy.mappings)) fail("mappings not an array");
  const answers = new Set<string>();
  for (const m of policy.mappings) {
    if (!text(m.bindingId) || !text(m.itemId) || !text(m.itemVersion) || !Number.isInteger(m.selectedAnswerIndex) || m.selectedAnswerIndex < 0) fail("mapping shape");
    if (!signals.has(m.signalId)) fail(`mapping to undefined signal ${m.signalId}`);
    const key = JSON.stringify([m.bindingId, m.itemId, m.itemVersion, m.selectedAnswerIndex]);
    if (answers.has(key)) fail("duplicate answer mapping");
    answers.add(key);
  }
}

/** Per-release registry (SLM G9 work order step 1). Each release resolves only through its own validated policy. */
export function createMisconceptionPolicyRegistry(policies: readonly MisconceptionPolicy[]) {
  const releases = new Set<string>();
  for (const policy of policies) {
    validateMisconceptionPolicy(policy);
    if (releases.has(policy.ontologyReleaseId)) throw new Error(`misconception_policy_invalid: two policies for ${policy.ontologyReleaseId}`);
    releases.add(policy.ontologyReleaseId);
  }
  const frozen = Object.freeze([...policies]);
  const policyFor = (ontologyReleaseId: string, ontologyReleaseIdentity: string): MisconceptionPolicy | null =>
    frozen.find((p) => p.ontologyReleaseId === ontologyReleaseId && p.ontologyReleaseIdentity === ontologyReleaseIdentity) ?? null;
  const resolve = (input: SignalQuery): string | null => {
    const policy = policyFor(input.ontologyReleaseId, input.ontologyReleaseIdentity);
    if (!policy) return null;
    return policy.mappings.find((mapping) =>
      mapping.bindingId === input.bindingId && mapping.itemId === input.itemId &&
      mapping.itemVersion === input.itemVersion && mapping.selectedAnswerIndex === input.selectedAnswerIndex
    )?.signalId ?? null;
  };
  return Object.freeze({ policies: frozen, policyFor, resolve });
}

// Add each reviewed release's policy here (one per release). The registry is the only executable source.
const registry = createMisconceptionPolicyRegistry([GRADE4_MATH_MISCONCEPTION_POLICY]);
export const misconceptionPolicyFor = registry.policyFor;

export function resolveGovernedMisconceptionSignal(input: SignalQuery): string | null {
  return registry.resolve(input);
}
