/**
 * What a very good lesson looks like, for the lesson writer (owner, 25 December 2026: "a combination of both").
 * 1. Our own accepted Grade 4 lesson, "Multiply hundreds, tens and ones" (package df24c30a, accepted 27 October 2026), as the model of
 *    shape, tone and depth. It is on another topic, so copied content is easy to see.
 * 2. What good primary mathematics lessons do, in our own words. No text of another publisher is kept here or sent to a model.
 */
import accepted from "@/curriculum/factory-v4/drafts/4.0.0-schoolday-primary-math.2-draft.1/g4-math-three-digit-products/candidate.json";

export const GOLDEN_EXAMPLE_SHA256 = "c0d4fa46329c0bc6b86147708125934d00e49a1877186e70c886144c2920dddc";
export const GOLDEN_TEACHING_RULES: readonly string[] = [
  "Start from real things the learner can hold or see, then a picture of the same amount, then the symbols. Use the same numbers in all three, so the learner sees one idea three ways.",
  "Always say why a step works, not only what to do: tie each number in the calculation to the objects or the picture.",
  "Name the whole every time. A fraction means nothing until the learner knows what it is a part of, and the parts must be equal.",
  "Treat a fraction as a count of one equal part: find one part first, then count how many parts are taken.",
  "Go from easy to harder: a small unit fraction first, then several parts, then a new situation. Change one thing at a time.",
  "In each worked example, finish with a check another way, such as counting the objects or putting the groups back together.",
  "Name the mistakes learners really make and show why each one fails with the picture. Feedback says what the wrong answer would mean, then gives the next step.",
  "Ask the learner to explain or draw, not only to give a number. Use short sentences and everyday Liberian settings that matter to the mathematics.",
];
/** Practice answer keys never travel in a request (C2 outbound inventory), so the example goes without them. */
const withoutKeys = (node: unknown): unknown => Array.isArray(node) ? node.map(withoutKeys) : node && typeof node === "object"
  ? Object.fromEntries(Object.entries(node).filter(([key]) => key !== "formativeKey").map(([key, value]) => [key, withoutKeys(value)])) : node;
/** The example and rules for a request, or nothing when we have no accepted lesson for that subject and age. */
export function goldenGuidance(family: string, grade: number) {
  if (family !== "MATHEMATICS" || grade < 3 || grade > 5) return {};
  return { teachingQuality: GOLDEN_TEACHING_RULES,
    acceptedExample: { note: "An accepted lesson on another topic. Match its clear explanations, exact feedback and careful numbers. Do not copy its topic, numbers, names or ids. Where it differs from the rules in this brief, the rules win: number of scenes, words in a scene, representations and method wording. Its formativeKey fields are left out here; yours are required, as candidateSchema says.", lesson: withoutKeys(accepted) } };
}
