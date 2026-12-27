/**
 * TEST-ONLY STRUCTURAL lesson for the AR1 keyless mock run (CoS 12-07). It is the committed multiplication template lesson
 * with every objective id remapped to AR1's obj4 and both template misconceptions collapsed onto AR1's single governed
 * signal. The WORDING IS STILL THE MULTIPLICATION TEMPLATE: this fixture exists only to drive the factory pipeline (order ->
 * package -> Assessment V2 forms -> GAM candidate) without a paid run. It is not fractions teaching content, is never
 * delivered, and must never be read as AR1's lesson. AR1's real lesson is generated (and academically reviewed) separately.
 */
import { fixtureLessonCandidateJson } from "./contractCompletePackage";

export const AR1_OBJECTIVE = "moe-math-g4-s1-p3-number-theory-and-fraction-obj4";
export const AR1_SIGNAL = "g4-fractions-numerator-denominator-reversal";
const TEMPLATE_OBJECTIVES = ["g4-math-three-digit-products-o1", "g4-math-three-digit-products-o2"];
const TEMPLATE_MISCONCEPTIONS = ["digits-without-place-value", "discard-regrouped-value"];

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const remap = (value: Json): Json => {
  if (typeof value === "string") return TEMPLATE_OBJECTIVES.includes(value) ? AR1_OBJECTIVE : TEMPLATE_MISCONCEPTIONS.includes(value) ? AR1_SIGNAL : value;
  if (Array.isArray(value)) {
    const out = value.map(remap);
    // Id lists that now repeat the single remapped id are de-duplicated.
    return out.every((v) => typeof v === "string") ? [...new Set(out as string[])] : out;
  }
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remap(v)]));
  return value;
};

export function ar1StructuralLessonCandidate(): Record<string, Json> {
  const lesson = remap(JSON.parse(fixtureLessonCandidateJson()) as Json) as Record<string, Json>;
  lesson.title = "STRUCTURAL MOCK (multiplication wording): AR1 pipeline fixture";
  // The two template misconceptions became one governed signal: keep a single entry.
  lesson.misconceptions = [{ id: AR1_SIGNAL, objectiveId: AR1_OBJECTIVE,
    description: "The numerator and denominator are reversed when naming a part of a set (structural mock).",
    response: "Count the equal groups for the denominator and the groups taken for the numerator (structural mock)." }];
  return lesson;
}
