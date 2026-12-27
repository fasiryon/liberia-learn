import type { V4Lesson } from "@/lib/curriculum/v4/candidates";

export type InstructionalSpec = { key: string; grade: number; subject: string; orderId: string; courseId: string | null; kind: string; title: string; minutes: number; objectives: string[] };

/** The lesson record (key, grade, subject, objectives) that a draft blueprint is built from. Not a lesson. */
export function supportLesson(spec: InstructionalSpec): V4Lesson {
  return { key: spec.key, file: `${spec.key}.json`, lessonId: `schoolday:${spec.key}`, grade: spec.grade, subject: spec.subject,
    objectives: spec.objectives.map((statement, i) => ({ id: `${spec.key}-o${i + 1}`, statement, moeReferences: [] })),
    source: { kind: "SYNTHETIC_DEMONSTRATION", reason: "Structural adapter for an original, unapproved factory instructional draft; no legacy row is replaced.", relatedRows: [] } };
}
