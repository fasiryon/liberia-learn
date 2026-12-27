export const CURRENT_GOVERNED_PROMPT_VERSIONS = Object.freeze({
  "lesson.deep": "3.0.1",
  "lesson.deep.v2": "1.0.0",
  // V4 generation (the factory canary) sends 1.2.0; 1.0.0 stays locked for V2_LEGACY reproduction (A6, T1 12-13).
  "curriculum.v2.lesson": "1.2.0",
  // Every factory prompt the live path can send, at the version it sends (A6, T1 12-13; all locked).
  "factory.v2.curriculum_architect": "1.1.0", // M1 C2: per-resource, contract-bearing (1.0.0 locked as history)
  "factory.v2.learning_science_designer": "1.1.0", // M1 C2: per-resource, contract-bearing (1.0.0 locked as history)
  "factory.v2.lesson_author": "1.0.0",
  "factory.v2.assessment_designer": "1.1.0", // M1 C2: per-resource, contract-bearing (1.0.0 locked as history)
  "factory.v2.project_practical_designer": "1.1.0", // M1 C2: per-resource, contract-bearing (1.0.0 locked as history)
  "factory.v2.media_accessibility": "1.1.0", // M1 C2: per-resource, contract-bearing (1.0.0 locked as history)
  "factory.v2.teacher_guide_section": "1.0.0", // M1 C2b: one call per teacher-guide section (T2 D2)
  "factory.v2.independent_quality_reviewer": "1.0.0",
  "factory.v2.answer-key-solver": "1.0.0",
  "factory.v2.rubric-reviewer": "1.1.0",
  "factory.p2b.ai.subject-sme.v1": "1.0.0",
  "factory.p2b.ai.curriculum-sme.v1": "1.0.0",
  "factory.p2b.ai.adjudicator.v1": "1.0.0",
});
