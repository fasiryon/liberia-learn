import accepted from "@/curriculum/factory-v4/drafts/4.0.0-schoolday-primary-math.2-draft.1/g4-math-three-digit-products/candidate.json";
import type { CandidateLessonV2 } from "@/lib/curriculum/v2/contract";
import { parseCandidateLessonV2 } from "@/lib/curriculum/v2/parse";
import type { V4Lesson } from "@/lib/curriculum/v4/candidates";
import type { InstructionalSpec } from "../support/lessonAuthor";

export const PRIMARY_MATH_SPECS: readonly InstructionalSpec[] = [
  { key: "g4-math-three-digit-products", grade: 4, subject: "MATH", orderId: "GO-G04-P1-MATH-U1", courseId: "stem1-g4-math", kind: "LESSON", title: accepted.title, minutes: accepted.estimatedMinutes,
    objectives: ["Multiply a three-digit whole number by one digit using a partitioned area model and a written calculation.", "Explain regrouping as preserving place value, including a zero digit in a product or factor."] },
];

/** The published Grade 4 mathematics draft, as a lesson writer would return it. */
export function authorPrimaryMath(lesson: V4Lesson): CandidateLessonV2 {
  if (!PRIMARY_MATH_SPECS.some((spec) => spec.key === lesson.key)) throw new Error(`primary_math_spec_missing:${lesson.key}`);
  return parseCandidateLessonV2(JSON.stringify(accepted));
}
