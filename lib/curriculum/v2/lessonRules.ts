/**
 * What a lesson generator must be told besides JSON shapes: every rule that can refuse a lesson after it parses.
 * The checks themselves live in registry.ts (blockSemantics), geometry.ts (shapeProblems) and v4/standard.ts.
 * __tests__/factory-lesson-writer-format.test.ts reads the refusal codes out of those files and fails when one is missing here.
 */
import type { BlockType } from "@/lib/learner-experience/teaching/registry";

type BlockRule = Readonly<{ blocks: readonly BlockType[]; codes: readonly string[]; rule: string }>;
const SHAPES: readonly BlockType[] = ["SHAPE_MODEL", "WORKED_SOLUTION", "NUMERIC_RESPONSE"];
export const BLOCK_RULES: readonly BlockRule[] = [
  { blocks: ["CHECK", "MISTAKE_ANALYSIS", "PREDICT_OBSERVE"], codes: ["formative_key_unknown_option", "option_id_duplicate"], rule: "formativeKey.expectedOptionId is the id of one of the options; option ids are all different." },
  { blocks: ["SORT"], codes: ["sort_card_group_unknown"], rule: "Every card's group is the id of one of the groups." },
  { blocks: SHAPES, codes: ["shape_unit_required", "rectangle_dimensions_invalid", "triangle_dimensions_invalid", "triangle_side_labels_inconsistent", "triangle_inequality_failed", "composite_rects_invalid", "composite_rects_overlap"],
    rule: "Leave shape out unless the problem is about a shape. A shape has a unit and sizes above 0; triangle side labels fit its base and height; composite rectangles have whole-number sizes and do not overlap." },
  { blocks: ["SHAPE_MODEL"], codes: ["shape_adjustable_invalid"], rule: "adjustable is only for a RECTANGLE, with min below max." },
  { blocks: ["NUMERIC_RESPONSE"], codes: ["independent_problem_has_hints", "guided_problem_requires_hints"], rule: "mode GUIDED has at least one hint; mode INDEPENDENT has hints []." },
  { blocks: ["NUMERIC_RESPONSE"], codes: ["numeric_key_disagrees_with_shape_area", "numeric_key_disagrees_with_shape_perimeter", "numeric_unit_kind_mismatch"], rule: "quantity AREA and unit kind AREA go together; for a plain number or a count use neither. With a shape, an AREA or PERIMETER key equals what the shape computes." },
  { blocks: ["NUMERIC_RESPONSE"], codes: ["misconception_value_equals_key"], rule: "A misconception's value is a wrong answer, never equal to the part's formativeKey.value." },
  { blocks: ["FRACTION_MODEL"], codes: ["fraction_shaded_exceeds_parts", "fraction_target_invalid"], rule: "shaded is not more than parts. interaction SHADE_TARGET has a target of at most one whole." },
  { blocks: ["FRACTION_EQUIVALENCE"], codes: ["fraction_equivalence_out_of_range"], rule: "base is at most one whole, and factor times its denominator is at most 24." },
  { blocks: ["FRACTION_NUMBER_LINE"], codes: ["number_line_key_not_on_ticks"], rule: "The key lies on the line and on a tick: denominator divides evenly by formativeKey.denominator." },
  { blocks: ["FRACTION_COMPARE"], codes: ["fraction_compare_key_wrong"], rule: "formativeKey.relation is the true relation of a to b." },
  { blocks: ["AREA_MODEL"], codes: ["area_model_split_a_wrong", "area_model_split_b_wrong"], rule: "splitA adds up to factorA, and splitB to factorB." },
  { blocks: ["PARTICLE_MODEL"], codes: ["particle_range_invalid"], rule: "minC is below maxC and startC lies between them." },
  { blocks: ["MAP_EXPLORER"], codes: ["map_region_unknown"], rule: "formativeKey.regionId is the id of a Liberian county." },
  { blocks: ["SOURCE_EVIDENCE"], codes: ["evidence_min_select_exceeds_supporting", "evidence_requires_distractors"], rule: "At least minSelect sentences support the answer and at least one does not." },
  { blocks: ["SENTENCE_BUILDER"], codes: ["sentence_order_uses_other_tiles"], rule: "Every accepted order uses exactly the given tiles." },
  { blocks: ["DATA_PLOT"], codes: ["data_points_not_ordered"], rule: "Points are in order of x." },
];
export const blockRulesFor = (types: readonly string[]) => BLOCK_RULES.filter((entry) => entry.blocks.some((type) => types.includes(type)))
  .map((entry) => `${entry.blocks.filter((type) => types.includes(type)).join(", ")}: ${entry.rule}`);

/** Codes of evaluateV4Standard that refuse a lesson (ERROR or BLOCKING). Fixed text, so a second attempt may be told them. */
export const V4_REFUSAL_CODES: ReadonlySet<string> = new Set(["v4_activity_share_low", "v4_assess_requires_handoff", "v4_block_misconception_unknown",
  "v4_blocks_in_mastery", "v4_guided_practice_short", "v4_hints_in_independent_phase", "v4_independent_practice_short", "v4_instruction_plan_missing",
  "v4_math_no_demonstration", "v4_math_practice_short", "v4_misconception_not_diagnosable", "v4_misconception_not_taught", "v4_no_assessment_handoff",
  "v4_paragraph_too_long", "v4_pattern_phase_missing", "v4_phase_not_in_pattern", "v4_retention_insufficient", "v4_scene_body_too_long",
  "v4_scene_phase_missing", "v4_subject_family_unknown", "v4_support_in_independent_phase", "v4_text_only_scene", "v4_transfer_missing"]);

/** How evaluateV4Standard adds up learner time. The numbers are compared with the registry by test. */
export const TIME_RULES: readonly string[] = [
  "Activity must be at least 60% of learner time; aim for 65% to 75%. Time is not judged, it is added up like this.",
  "Explanation: 1 second for every 2.5 words of content.body and keyPoints; 20 seconds for each WORKED_SOLUTION step; 15 for each STEP_REVEAL step; 15 for a CALLOUT; 10 for an EQUATION. Picture blocks are explanation too, even when the learner works with them: FRACTION_MODEL 15 with interaction NONE, otherwise 60; ARRAY_MODEL 25, or 60 when adjustable; FRACTION_EQUIVALENCE 60.",
  "Activity: 75 seconds for each NUMERIC_RESPONSE part; 40 for each CHECK item; 90 for a MISTAKE_ANALYSIS; 60 for a FRACTION_NUMBER_LINE; 45 for a FRACTION_COMPARE; 15 for each SORT card. Scene interactions: 40 for each SINGLE_CHOICE item, 120 for each FREE_RESPONSE prompt, 15 for each DIAGRAM_REVEAL step.",
  "Add it up before you answer. Keep content.body and keyPoints together under 40 words a scene on average, and use at least 9 problems.",
];

/** How practice is counted: work in another phase does not count, however good it is. */
export const MATH_PRACTICE_RULES: readonly string[] = [
  "Every phase in the pattern has at least one scene. Practice counts only in the right phase, and each scene must name the objective. The least for each demonstrated concept is limits.mathPracticePerConcept:",
  "visuals: a picture block (for example FRACTION_MODEL, ARRAY_MODEL or FRACTION_NUMBER_LINE) in a VISUALIZE scene. A picture in DEMONSTRATE does not count.",
  "workedExamples: a WORKED_SOLUTION or STEP_REVEAL block, in a DEMONSTRATE scene. guided: problems in SOLVE_WITH_SUPPORT scenes. independent: problems in PRACTICE_INDEPENDENTLY scenes, not counting MISTAKE_ANALYSIS.",
  "mistakes: a MISTAKE_ANALYSIS block in the ANALYZE_MISTAKE scene. transfer: a problem in an APPLY scene.",
  "Every scene except ORIENT, RETRIEVE and ASSESS has a block or a learner interaction. Scenes in PRACTICE_INDEPENDENTLY and APPLY have hints [].",
];
