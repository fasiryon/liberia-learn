/**
 * The closed family of codes a retry may send to a provider (Atlas M1 review 12-17, item 4). A failure record keeps its full
 * code for people; what goes back to a model is rebuilt here from four things only: a listed code name, field names of the
 * factory's own schemas, array positions, and ids the plan already governs. Anything else becomes a fixed word, so text a
 * model wrote (or a parser message quoting it) can never travel in a "code".
 */
import { payloadSchemas } from "./authoringContract";
import { INTEGRITY_KEYS } from "./seal";
import { phaseSectionSchema, teacherSupportSchema } from "./teacherGuide";
import { z } from "zod";

/** Sent in place of a code that is not in the family: the unit failed validation, with no detail. */
export const UNLISTED_RETRY_CODE = "validation_failed_unlisted";
const SCHEMA_ISSUES = [
  "custom", "invalid_element", "invalid_format", "invalid_key", "invalid_type", "invalid_union", "invalid_value", "not_multiple_of", "too_big",
  "too_small", "unrecognized_keys",
];
const ASSESSMENT_ISSUES = [
  "attempt_policy_invalid", "blueprint_objective_under_covered", "blueprint_total_mismatch", "cognitive_demand_invalid", "content_hash_mismatch",
  "curriculum_release_required", "difficulty_invalid", "form_definition_pin_mismatch", "form_duplicate_item", "form_hash_mismatch",
  "form_item_hash_mismatch", "form_item_missing", "form_item_objective_outside_definition", "form_item_points_invalid", "form_items_required",
  "grade_invalid", "item_hash_mismatch", "item_type_invalid", "key_kind_not_allowed_for_type", "key_option_unknown", "key_options_invalid",
  "marking_invalid", "marking_on_auto_scored_item", "matching_key_invalid", "matching_key_unknown", "max_points_invalid", "model_answer_invalid",
  "numeric_key_invalid", "numeric_unit_credit_invalid", "numeric_units_required", "objective_alignment_missing",
  "objective_both_national_and_extension", "objectives_invalid", "objectives_required", "option_feedback_duplicate",
  "option_feedback_not_allowed_for_type", "option_feedback_on_correct_option", "option_feedback_option_unknown", "option_feedback_text_required",
  "options_required", "ordering_key_invalid", "prompt_required", "protected_field_in_learner_content", "provenance_authors_required",
  "purpose_invalid", "randomization_policy_required", "required", "rubric_criteria_required", "rubric_max_points_mismatch",
  "schema_version_unsupported", "scoring_spec_hash_mismatch", "short_answers_required", "spec_item_mismatch", "time_limit_invalid",
];
const CODES = [
  // executor and manager
  "response_not_json", "response_truncated_at_output_limit", "reply_refused", "reply_empty", "reply_incomplete", "dependency_unavailable",
  "resource_dependency_missing", "generator_envelope_field_forbidden", "resource_invalid_resource_id_mismatch",
  "resource_invalid_activity_contract_invalid",
  // seal.ts
  "seal_field_authored", "seal_form_definition_unbound", "seal_form_item_unbound", "seal_item_duplicate", "seal_spec_duplicate", "seal_spec_missing",
  "seal_spec_unbound",
  // quality.ts (non-lesson; a lesson retry carries no codes)
  "activity_accessibility_missing", "activity_contract_invalid", "activity_hash_mismatch", "activity_identity_mismatch",
  "activity_objective_mismatch", "activity_payload_required", "artifact_fields_invalid", "artifact_hash_mismatch", "artifact_version_invalid",
  "assessment_form_closure_mismatch", "assessment_item_set_invalid", "assessment_objective_unknown", "assessment_offline_not_capture_only",
  "assessment_payload_required", "assessment_purpose_mismatch", "assessment_scope_mismatch", "assessment_spec_missing", "blueprint_pin_mismatch",
  "candidate_has_authority_attestations", "document_payload_required", "document_reference_not_hash_dependency", "document_reference_unknown",
  "form_scoring_points_mismatch", "independent_evidence_assistance", "payload_fields_invalid", "payload_kind_unknown", "protected_resource_audience",
  "resource_not_in_role_plan", "transfer_context_not_new",
  // teacherGuide.ts
  "tg_admin_advisory_missing", "tg_admin_delivery_window_mismatch", "tg_admin_reference_mismatch", "tg_admin_task_duplicate",
  "tg_admin_task_foreign", "tg_admin_task_missing", "tg_admin_untimed_window_scheduled", "tg_admin_window_or_scoring_mismatch",
  "tg_admin_window_overbooked", "tg_admin_window_unscheduled", "tg_closure_missing", "tg_closure_outside_last_phase",
  "tg_cross_section_contradiction", "tg_demonstration_unscripted", "tg_error_duplicate", "tg_explicit_demonstrations_insufficient",
  "tg_explicit_model_explanation_missing", "tg_guided_errors_insufficient", "tg_guided_method_missing", "tg_intervention_misconception_ungoverned",
  "tg_intervention_missing", "tg_material_unlisted", "tg_method_duplicate", "tg_method_missing", "tg_method_solution_unverified",
  "tg_method_unknown", "tg_misconception_ungoverned", "tg_objective_set_mismatch", "tg_objective_uncovered", "tg_objective_unknown",
  "tg_phase_minutes_mismatch", "tg_phase_overbooked", "tg_phase_script_incomplete", "tg_protected_material", "tg_section_bytes_mismatch",
  "tg_section_duplicate", "tg_section_foreign", "tg_section_foreign_execution", "tg_section_id_mismatch", "tg_section_missing",
  "tg_section_not_json", "tg_section_request_unbound", "tg_section_stale_input", "tg_section_stale_plan",
  // protectedDocuments.ts
  "protected_authored_conflict", "protected_document_ambiguous", "protected_document_artifact_missing", "protected_document_audience",
  "protected_document_has_dependent", "protected_document_unplanned", "protected_item_duplicate", "protected_item_hash_mismatch",
  "protected_item_or_spec_missing", "protected_item_scoring_unplanned", "protected_rubric_scoring_mismatch", "protected_section_duplicate",
  "protected_section_extra", "protected_spec_hash_mismatch",
];
export const RETRY_CODE_FAMILY: ReadonlySet<string> = new Set([
  ...CODES, ...ASSESSMENT_ISSUES.map((c) => `assessment_${c}`),
  ...["schema_", "seal_schema_", "tg_schema_"].flatMap((prefix) => SCHEMA_ISSUES.map((c) => prefix + c)),
]);
/** Fixed details a protected-document conflict names (protectedDocuments.ts authoredEntryProblems). */
const CONFLICTS: ReadonlySet<string> = new Set([
  "claim_conflicts_with_spec", "claim_denies_correct_answer", "feedback_credits_wrong_choice", "points_unbound", "rubric_descriptor_contradicted",
  "rubric_number_unbound", "rubric_points_unbound", "scoring_instruction_ambiguous", "statement_names_wrong_option", "statement_number_unbound",
  "ANSWER_KEY", "RUBRIC",
]);
const FACT_INDEX = /^fact_missing_\d{1,3}$/;

function propertyNames(node: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(node)) for (const child of node) propertyNames(child, out);
  else if (node && typeof node === "object") for (const [key, child] of Object.entries(node)) {
    if (key === "properties" && child && typeof child === "object") for (const name of Object.keys(child)) out.add(name);
    propertyNames(child, out);
  }
  return out;
}
let fields: Set<string> | null = null;
/** Every field name of the schemas an author fills in, plus the envelope and the sealed fields. */
const fieldNames = () => fields ??= propertyNames([payloadSchemas("ASSESSMENT"), payloadSchemas("ACTIVITY"), payloadSchemas("DOCUMENT"),
  ...[phaseSectionSchema, teacherSupportSchema].map((schema) => z.toJSONSchema(schema, { unrepresentable: "any" }))],
  new Set(["$", "resources", "id", "version", "payload", "kind", "definition", "form", "items", "specs", ...INTEGRITY_KEYS]));

/**
 * A path with unknown names replaced by "field". A number survives only as a position directly after a known name: in
 * brackets, or after a dot when the path comes from a schema issue (its dotted numbers are list positions; elsewhere a
 * dotted number can be a key the model wrote).
 */
function closedPath(path: string, schemaPath: boolean): string {
  let known = false;
  return path.replace(/[^.[\]]+/g, (segment, at: number) => {
    const index = /^\d{1,3}$/.test(segment);
    const keep: boolean = index ? known && (schemaPath || path[at - 1] === "[") : fieldNames().has(segment);
    known = keep && !index;
    return keep ? segment : "field";
  });
}

/** The code as it may be sent, for a code already routed to `unit` (it ends in `:<unit>`). */
export function closedRetryCode(code: string, unit: string, governedIds: ReadonlySet<string>): string {
  const [head, ...rest] = code.slice(0, -(unit.length + 1)).split(/([@:])/);
  if (!RETRY_CODE_FAMILY.has(head)) return `${UNLISTED_RETRY_CODE}:${unit}`;
  return head + rest.map((part, i) => (i % 2 === 0 || governedIds.has(part) || CONFLICTS.has(part) || FACT_INDEX.test(part) ? part : closedPath(part, head.includes("schema_")))).join("") + `:${unit}`;
}
