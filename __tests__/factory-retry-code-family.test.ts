/**
 * Atlas M1 review 12-17, item 4: "Before any paid call require a closed family of structural error codes and typed
 * indices in place of arbitrary strings matching RETRY_CODE." What a retry sends to a provider is built only from fixed
 * code names, schema field names, array positions and ids the plan already governs. $0: no transport.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { retryPlan } from "@/lib/content-factory/v2/modelExecutors";
import { SealRefusal, sealResourceDraft } from "@/lib/content-factory/v2/seal";
import { RETRY_CODE_FAMILY, UNLISTED_RETRY_CODE } from "@/lib/content-factory/v2/retryCodes";

const Q = "g4-frac-obj4-quiz", KEY = "g4-frac-obj4-key", ITEM = "g4-frac-obj4-quiz-i1";
const sent = (code: string, governed: string[] = [ITEM]) => retryPlan([code], [Q, KEY], governed).codesFor.get(code.endsWith(`:${KEY}`) ? KEY : Q);

describe("retry codes sent to a provider are a closed family", () => {
  it.each([
    `response_not_json:${Q}`, `response_truncated_at_output_limit:${Q}`, `reply_refused:${Q}`,
    `schema_too_small@resources:${Q}`, `seal_schema_invalid_type@items.3.stimulus.prompt:${Q}`, `seal_field_authored:definition.contentHash:${Q}`,
    `seal_spec_missing:items[2]:${Q}`, `assessment_purpose_mismatch:${Q}`, `assessment_key_option_unknown:${Q}`, `dependency_unavailable:${KEY}:${Q}`,
    `protected_authored_conflict@${ITEM}@claim_conflicts_with_spec:${KEY}`, `protected_authored_conflict@${ITEM}@fact_missing_0:${KEY}`,
  ])("keeps the listed code %s unchanged", (code) => { expect(sent(code)).toEqual([code]); });

  it.each([
    ["a value inside an unlisted code", `expected_9@items[2]:${Q}`],
    ["a parser message turned into a code", `resource_invalid_the_answer_is_12:${Q}`],
    ["a validator message turned into a code", `candidate_invalid_correct_option_b:${Q}`],
    ["a listed prefix with an invented ending", `seal_schema_answer_is_12@items:${Q}`],
    ["an inherited object name", `constructor:${Q}`],
  ])("replaces %s with one fixed code", (_n, code) => { expect(sent(code)).toEqual([`${UNLISTED_RETRY_CODE}:${Q}`]); });

  it.each([
    ["a field name the model invented", `seal_field_authored:the_answer_is_12.contentHash:${Q}`, `seal_field_authored:field.contentHash:${Q}`],
    ["a number that is not an array position", `schema_invalid_type@12:${Q}`, `schema_invalid_type@field:${Q}`],
    ["a number after an invented field", `schema_invalid_type@items.0.answer.12:${Q}`, `schema_invalid_type@items.0.field.field:${Q}`],
    ["a number too long for a position", `schema_invalid_type@items.123456:${Q}`, `schema_invalid_type@items.field:${Q}`],
    ["an id the plan does not govern", `protected_section_extra@answer-12:${KEY}`, `protected_section_extra@field:${KEY}`],
  ])("removes %s", (_n, code, out) => { expect(sent(code)).toEqual([out]); });

  it("removes a number the model used as a field name (T1 finding on 2bb7e5dc)", () => {
    const raised = (payload: unknown) => { try { sealResourceDraft({ id: Q, version: "1.0.0", payload }); return []; } catch (e) { return [...(e as SealRefusal).codes]; } };
    const keyed = raised({ kind: "ASSESSMENT", definition: {}, form: {}, specs: [], items: { "12": { contentHash: "x" } } });
    expect(keyed).toEqual(["seal_field_authored:items.12.contentHash"]);
    expect(sent(`${keyed[0]}:${Q}`)).toEqual([`seal_field_authored:items.field.contentHash:${Q}`]);
    expect(sent(`seal_field_authored:items.3.items.4.contentHash:${Q}`)).toEqual([`seal_field_authored:items.field.items.field.contentHash:${Q}`]);
    const listed = raised({ kind: "ASSESSMENT", definition: {}, form: {}, specs: [], items: [{ contentHash: "x" }] });
    expect(sent(`${listed[0]}:${Q}`)).toEqual([`seal_field_authored:items[0].contentHash:${Q}`]);
  });

  it("still stops, with no dispatch, on an unassignable, unsafe or uncertain code", () => {
    expect(retryPlan(["role_output_set_mismatch"], [Q]).stop).toBe("unassignable");
    expect(retryPlan([`the answer is 3/4:${Q}`], [Q]).stop).toBe("unsafe_code");
    expect(retryPlan([`provider_settlement_unknown:${Q}`], [Q]).stop).toBe("uncertain:provider_settlement_unknown");
  });

  it("lists every code the checkers can raise (a new code must be added here on purpose)", () => {
    const read = (path: string) => readFileSync(path, "utf8");
    const raised = [
      ...[...read("lib/content-factory/v2/quality.ts").split("export function checkPackage")[0].matchAll(/fail\("([a-z0-9_]+)"\)/g)].map((m) => m[1]).filter((c) => !/^(v4_|lesson_|scene_|instructional_|offline_fallback)/.test(c)),
      ...[...read("lib/assessment/v2/validator.ts").matchAll(/code: "([a-z_]+)"/g)].map((m) => `assessment_${m[1]}`),
      ...[...read("lib/content-factory/v2/teacherGuide.ts").matchAll(/`(tg_[a-z_]+):\$/g)].map((m) => m[1]),
      ...[...read("lib/content-factory/v2/protectedDocuments.ts").matchAll(/`(protected_[a-z_]+):\$/g)].map((m) => m[1]),
      ...[...read("lib/content-factory/v2/seal.ts").matchAll(/["`](seal_[a-z_]+)[@:]/g)].map((m) => m[1]),
    ];
    expect(raised.length).toBeGreaterThan(100);
    expect([...new Set(raised)].filter((c) => !RETRY_CODE_FAMILY.has(c))).toEqual([]);
  });
});
