/**
 * M1 C2 ($0): schema-aware, per-resource authoring. Owner directives 12-14 A2/A4/A7 and owner C2 authorization items 1-9.
 * - Contract sufficiency: every authoring prompt carries the contract of the exact resource it must produce, and that
 *   contract is generated from the validator's own schemas (pinned digests).
 * - Seal: integrity hashes are computed by trusted code; an authored hash is refused; validation is unchanged.
 * - Realistic failures: truncated, malformed, skeleton-only (the real canary-1 planning response), authored hash, wrong
 *   count, wrong id. Each is refused with an attributable code, and the retry carries those exact codes for that resource.
 * Fixture output is never presented as AI generation.
 */
import { PINNED_MODELS } from "@/lib/ai/pinnedCompletion";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES, type UnitBlueprint } from "@/lib/content-factory/v2/blueprint";
import { AUTHORING_PROMPT_VERSION, retryPlan, runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { loadOrderRules } from "@/lib/content-factory/v2/orderRules";
import { authoringContract, contractDigest, payloadKindFor, payloadSchemas } from "@/lib/content-factory/v2/authoringContract";
import { SealRefusal, sealResourceDraft, SEALED_FIELDS } from "@/lib/content-factory/v2/seal";
import { documentSchema, parseResourceDraft } from "@/lib/content-factory/v2/quality";
import { activityDefinitionSchema } from "@/lib/activity-definition/v1/validator";
import { assessmentDefinitionCandidateSchema, assessmentFormCandidateSchema, assessmentItemCandidateSchema, protectedScoringCandidateSchema } from "@/lib/assessment/v2/parse";
import { getPrompt } from "@/lib/ai/promptRegistry";
import { validateDefinition } from "@/lib/assessment/v2/validator";
import { mockProviders, unsealDraft } from "./fixtures/factory/mockProviders";
import { fixtureRoleDrafts } from "./fixtures/factory/contractCompletePackage";
import { AR1_AUTHORED } from "./fixtures/factory/ar1MockAuthored";
import { AR1_SIGNAL, ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
const PINS = JSON.parse(readFileSync("__tests__/fixtures/factory/authoring-contract-pins.json", "utf8")) as Record<string, string>;
const REAL_CANARY1 = JSON.parse(readFileSync("__tests__/fixtures/factory/canary1-architect-responses.json", "utf8")) as { responses: string[] };
const MAX_OUT = 8000;

const ar1 = () => buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") }).blueprint;
const fixtureOptions = { authored: AR1_AUTHORED, lessonCandidate: ar1StructuralLessonCandidate(),
  teacherGuideExtra: `Misconception ${AR1_SIGNAL} (structural mock): ask how many equal groups there are before naming the fraction.` };
const authoringRoles = (b: UnitBlueprint) => [...new Set(b.resources.filter((r) => r.kind !== "LESSON").map((r) => r.role))];

type Sent = { key: string; version: string; body: string; resourceId: string | null };
/** Runs AR1 at $0. `override(resourceId, attempt)` may replace the mock's answer for one per-resource request. */
async function run(override?: (resourceId: string, attempt: number) => { content: string; outputTokens?: number } | { throws: string } | null) {
  const blueprint = ar1();
  const fixture = mockProviders(blueprint, fixtureOptions);
  const sent: Sent[] = [];
  const complete = (async (req: { aiUsage?: { promptKey?: string; promptVersion?: string }; messages: { content: unknown }[]; provider: string }) => {
    const body = req.messages.map((m) => String(m.content)).join("\n");
    const resourceId = /CONTRACT \S+ for resource (\S+) \(/.exec(body)?.[1] ?? null;
    sent.push({ key: req.aiUsage?.promptKey ?? "", version: req.aiUsage?.promptVersion ?? "", body, resourceId });
    if (resourceId && override) {
      const attempt = (JSON.parse(body.slice(body.lastIndexOf("INPUT: ") + 7)) as { attempt: number }).attempt;
      const replaced = override(resourceId, attempt);
      if (replaced && "throws" in replaced) throw new Error(replaced.throws); // transport failure after dispatch
      if (replaced && "content" in replaced) return { content: replaced.content, model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 100, outputTokens: replaced.outputTokens ?? 900, estimatedCostUSD: 0.0015, latencyMs: 1 };
    }
    return (fixture as (r: unknown) => Promise<unknown>)(req);
  }) as never;
  const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
  const proof = await runModelFactory({ manifestProvenance: "FIXTURE", blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-14T09:13:37.000Z",
    complete, budget: { usd: 25, tokens: 6_000_000, calls: 30, maxOutputTokens: MAX_OUT } });
  return { blueprint, proof, sent };
}
const briefOf = (s: Sent) => JSON.parse(s.body.slice(s.body.lastIndexOf("INPUT: ") + 7)) as { attempt: number; previousValidationCodes: string[]; resource: { id: string } };
const roleErrors = (proof: Awaited<ReturnType<typeof run>>["proof"]) => proof.result.events.filter((e) => e.error).map((e) => `${e.role}#${e.attempt}:${e.error}`);

describe("C2 contract sufficiency (acceptance)", () => {
  it("every authoring role sends one prompt per planned resource, each carrying that resource's generated contract", async () => {
    const { blueprint, sent } = await run();
    // The TEACHER_GUIDE is authored as six section units (C2b, T2 D2), checked below.
    const planned = blueprint.resources.filter((r) => r.kind !== "LESSON" && r.kind !== "TEACHER_GUIDE");
    expect(planned.length).toBe(9);
    for (const resource of planned) {
      const prompts = sent.filter((s) => s.resourceId === resource.id);
      expect(prompts, resource.id).toHaveLength(1);
      expect(prompts[0].key).toBe(`factory.v2.${resource.role.toLowerCase()}`);
      expect(prompts[0].version).toBe(AUTHORING_PROMPT_VERSION);
      expect(prompts[0].body).toContain(authoringContract(blueprint, resource, loadOrderRules(blueprint)).text);
    }
    // No role-level (contract-less) authoring call remains.
    expect(sent.filter((s) => s.key.startsWith("factory.v2.") && s.version === "1.0.0" && !["factory.v2.answer-key-solver", "factory.v2.teacher_guide_section"].includes(s.key))).toEqual([]);
    const sections = sent.filter((s) => s.key === "factory.v2.teacher_guide_section");
    const sectionIds = ["teacher-support", ...(blueprint.packageRequirements?.phases ?? []).map((ph) => ph.phase)];
    expect(sections).toHaveLength(6);
    for (const sid of sectionIds) expect(sections.filter((s) => s.body.includes(`SECTION CONTRACT teacher-guide/2.0.0 for section ${sid} of g4-frac-obj4-teacher-guide.`)), sid).toHaveLength(1);
  });

  it("the V prompts (1.0.0) fail the same check for every role that plans a non-lesson resource (the RED baseline)", () => {
    const blueprint = ar1();
    const red = authoringRoles(blueprint).filter((role) => {
      const template = getPrompt(`factory.v2.${role.toLowerCase()}`, "1.0.0").template;
      return blueprint.resources.filter((r) => r.role === role && r.kind !== "LESSON").some((r) => !template.includes(authoringContract(blueprint, r, loadOrderRules(blueprint)).text));
    });
    expect(red.sort()).toEqual(authoringRoles(blueprint).sort());
    expect(red.length).toBeGreaterThanOrEqual(2);
  });

  it("AR1 payload kinds are what validateArtifact requires", () => {
    const blueprint = ar1();
    const kinds = Object.fromEntries(blueprint.resources.map((r) => [r.id, payloadKindFor(blueprint, r)]));
    expect(kinds["g4-frac-obj4-lesson"]).toBe("LESSON");
    for (const id of ["g4-frac-obj4-quiz", "g4-frac-obj4-quiz-followup", "g4-frac-obj4-retention", "g4-frac-obj4-transfer"]) expect(kinds[id]).toBe("ASSESSMENT");
    for (const id of ["g4-frac-obj4-teacher-guide", "g4-frac-obj4-answer-key", "g4-frac-obj4-rubric"]) expect(kinds[id]).toBe("DOCUMENT");
  });
});

describe("C2 contract is generated from the validator's own schemas (no drift)", () => {
  const props = (s: z.ZodType) => z.toJSONSchema(s, { unrepresentable: "any" }) as { properties: Record<string, unknown>; required: string[] };
  it("every required validator field is in the contract, except exactly the sealed integrity fields", () => {
    const a = payloadSchemas("ASSESSMENT") as Record<string, any>;
    const check = (contract: { properties: Record<string, unknown>; required?: string[] }, source: z.ZodType, sealed: readonly string[]) => {
      const src = props(source);
      expect(Object.keys(contract.properties).sort()).toEqual(Object.keys(src.properties).filter((k) => !sealed.includes(k)).sort());
      expect([...(contract.required ?? [])].sort()).toEqual(src.required.filter((k) => !sealed.includes(k)).sort());
    };
    check(a.definition, assessmentDefinitionCandidateSchema, SEALED_FIELDS.assessmentDefinition);
    check(a.items.items, assessmentItemCandidateSchema, SEALED_FIELDS.assessmentItem);
    check(a.form, assessmentFormCandidateSchema, SEALED_FIELDS.assessmentForm);
    check(a.specs.items, protectedScoringCandidateSchema, []);
    check((payloadSchemas("ACTIVITY") as any).definition, activityDefinitionSchema, SEALED_FIELDS.activity);
    check((payloadSchemas("DOCUMENT") as any).document, documentSchema, []);
  });
  it("contract digests are pinned: a validator schema change is a deliberate, reviewed contract change", () => {
    for (const kind of ["ASSESSMENT", "ACTIVITY", "DOCUMENT"] as const) expect(contractDigest(kind), kind).toBe(PINS[kind]);
  });
});

describe("C2/C9 seal: trusted integrity fields only, Atlas 12-14 conditions; validation unchanged", () => {
  const blueprint = ar1();
  const drafts = fixtureRoleDrafts(blueprint, "ASSESSMENT_DESIGNER", fixtureOptions);
  type U = { payload: { definition: Record<string, any>; form: Record<string, any>; items: Record<string, any>[]; specs: Record<string, any>[] } };
  const fresh = () => unsealDraft(drafts[0]) as U;
  const codesOf = (fn: () => unknown) => { try { fn(); } catch (e) { if (e instanceof SealRefusal) return [...e.codes].sort(); throw e; } return []; };

  it("an unsealed draft sealed by the factory equals the trusted sealed draft, and parses strictly", () => {
    for (const draft of drafts) {
      const sealed = sealResourceDraft(unsealDraft(draft));
      expect(sealed).toEqual(JSON.parse(JSON.stringify(draft)));
      expect(() => parseResourceDraft(sealed)).not.toThrow();
    }
  });
  it("repeat: sealing is deterministic and never mutates its input", () => {
    const input = fresh(); const before = JSON.stringify(input);
    expect(JSON.stringify(sealResourceDraft(input))).toBe(JSON.stringify(sealResourceDraft(fresh())));
    expect(JSON.stringify(input)).toBe(before);
  });
  it("supplied integrity fields are refused at every depth (never overwritten)", () => {
    const u = fresh();
    u.payload.items[0].itemHash = "a".repeat(64);
    u.payload.form.formHash = "b".repeat(64);
    u.payload.form.items[0].itemHash = "c".repeat(64);
    u.payload.form.definition.contentHash = "d".repeat(64);
    u.payload.specs[0].contentHash = "e".repeat(64); // nested, where no seal exists at all
    expect(codesOf(() => sealResourceDraft(u))).toEqual([
      "seal_field_authored:form.definition.contentHash", "seal_field_authored:form.formHash", "seal_field_authored:form.items[0].itemHash",
      "seal_field_authored:items[0].itemHash", "seal_field_authored:specs[0].contentHash"].sort());
  });
  it("a DOCUMENT carrying an integrity key anywhere is refused too", () => {
    const doc = { id: "x", version: "1.0.0", payload: { kind: "DOCUMENT", title: "t", sections: [{ heading: "h", text: "t", formHash: "f".repeat(64) }] } };
    expect(codesOf(() => sealResourceDraft(doc))).toEqual(["seal_field_authored:sections[0].formHash"]);
  });
  it("unknown fields are refused BEFORE sealing, by the exact strict schema", () => {
    const u = fresh(); u.payload.items[0].approvedBy = "model";
    expect(codesOf(() => sealResourceDraft(u))).toEqual(["seal_schema_unrecognized_keys@items[0]"]);
  });
  it("malformed shape is refused before sealing (nothing reaches the hash functions)", () => {
    expect(codesOf(() => sealResourceDraft({ id: "x", version: "1.0.0", payload: { kind: "ASSESSMENT", definition: "not an object" } })))
      .toEqual(["seal_schema_invalid_type@definition", "seal_schema_invalid_type@form", "seal_schema_invalid_type@items", "seal_schema_invalid_type@specs"]);
  });
  it("cross-item mismatch: a form pin to an item version that does not exist is refused, not rebound", () => {
    const u = fresh(); u.payload.form.items[0].itemVersion = "9.9.9";
    expect(codesOf(() => sealResourceDraft(u))).toEqual(["seal_form_item_unbound:form.items[0]"]);
  });
  it("malformed dependency: unbound or missing spec, or a form naming another definition, is refused, not repaired", () => {
    const a = fresh(); a.payload.specs[0].itemId = "not-an-item";
    expect(codesOf(() => sealResourceDraft(a))).toEqual(["seal_spec_missing:items[0]", "seal_spec_unbound:specs[0]"]);
    const b = fresh(); b.payload.form.definition.version = "9.9.9";
    expect(codesOf(() => sealResourceDraft(b))).toEqual(["seal_form_definition_unbound:form.definition"]);
  });
  it("tamper: content changed after sealing is refused by the unchanged strict validator", () => {
    const sealed = sealResourceDraft(fresh()) as U;
    sealed.payload.definition.title = `${sealed.payload.definition.title} (edited)`;
    expect(validateDefinition(sealed.payload.definition as never).issues.map((i) => i.code)).toContain("content_hash_mismatch");
    const untouched = sealResourceDraft(fresh()) as U;
    expect(validateDefinition(untouched.payload.definition as never).issues.map((i) => i.code)).not.toContain("content_hash_mismatch");
  });
});

describe("C2 end to end at $0 (fixture content, never presented as AI output)", () => {
  it("AR1 completes authoring with one call per non-lesson resource and no authoring failure", async () => {
    const { proof, sent } = await run();
    expect(roleErrors(proof)).toEqual([]);
    expect(sent.filter((s) => s.resourceId).length).toBe(9);
    expect(sent.filter((s) => s.key === "factory.v2.teacher_guide_section")).toHaveLength(6);
  });
});

describe("C2 realistic failures: refused with attributable codes; the retry carries them (owner item 9)", () => {
  const target = "g4-frac-obj4-quiz";
  const cases: [string, (attempt: number) => { content: string; outputTokens?: number } | null, RegExp][] = [
    ["truncated at the output limit", (a) => (a === 1 ? { content: '{"resources":[{"id":"g4-frac-obj4-quiz","version":"1.0.0","payload":{"kind":"ASSESSMENT","definition":{', outputTokens: MAX_OUT } : null), /^response_truncated_at_output_limit:g4-frac-obj4-quiz$/],
    ["malformed JSON", (a) => (a === 1 ? { content: "Here is the quiz: {resources: [" } : null), /^response_not_json:g4-frac-obj4-quiz$/],
    ["skeleton-only: the real canary-1 planning response (metadata in place of content)", (a) => (a === 1 ? { content: REAL_CANARY1.responses[0] } : null), /^schema_too_big@resources:g4-frac-obj4-quiz$/],
    ["two resources in one response", (a) => (a === 1 ? { content: JSON.stringify({ resources: [{}, {}] }) } : null), /^schema_too_big@resources:g4-frac-obj4-quiz$/],
    ["wrong resource id", (a) => (a === 1 ? { content: JSON.stringify({ resources: [{ id: "g4-frac-obj4-homework", version: "1.0.0", payload: {} }] }) } : null), /^resource_invalid_resource_id_mismatch:g4-frac-obj4-quiz$/],
    ["valid-but-empty envelope (no payload content)", (a) => (a === 1 ? { content: JSON.stringify({ resources: [{ id: "g4-frac-obj4-quiz", version: "1.0.0", payload: { kind: "ASSESSMENT" } }] }) } : null), /^seal_schema_invalid_type@definition:g4-frac-obj4-quiz$/],
  ];
  it.each(cases)("%s", async (_name, answer, code) => {
    const { proof, sent } = await run((id, attempt) => (id === target ? answer(attempt) : null));
    const errors = roleErrors(proof).filter((e) => e.startsWith("ASSESSMENT_DESIGNER#1:"));
    expect(errors).toHaveLength(1);
    const codes = errors[0].slice("ASSESSMENT_DESIGNER#1:".length).split(";");
    expect(codes.some((c) => code.test(c)), codes.join(" | ")).toBe(true);
    // The follow-up depends on the quiz (same role), so it is held back, never authored without its dependency.
    expect(codes).toContain(`dependency_unavailable:${target}:g4-frac-obj4-quiz-followup`);
    // Attempt 2 regenerates ONLY the named resources, and each prompt carries exactly its own codes.
    const second = sent.filter((s) => s.resourceId && briefOf(s).attempt === 2);
    expect(second.map((s) => s.resourceId)).toEqual([target, "g4-frac-obj4-quiz-followup"]);
    expect(briefOf(second[0]).previousValidationCodes).toEqual(codes.filter((c) => c.endsWith(`:${target}`)));
    // The repaired attempt then succeeds; nothing else failed.
    expect(roleErrors(proof).filter((e) => !e.startsWith("ASSESSMENT_DESIGNER#1:"))).toEqual([]);
  });

  it("an authored integrity hash is refused (seal), never accepted or overwritten", async () => {
    const blueprint = ar1();
    const draft = fixtureRoleDrafts(blueprint, "ASSESSMENT_DESIGNER", fixtureOptions).find((d) => d.id === target)!;
    const withHash = unsealDraft(draft) as { payload: { definition: Record<string, unknown> } };
    withHash.payload.definition.contentHash = "c".repeat(64);
    const { proof } = await run((id, attempt) => (id === target && attempt === 1 ? { content: JSON.stringify({ resources: [withHash] }) } : null));
    expect(roleErrors(proof)).toEqual([`ASSESSMENT_DESIGNER#1:seal_field_authored:definition.contentHash:${target};dependency_unavailable:${target}:g4-frac-obj4-quiz-followup`]);
  });

  it("a resource refused twice fails the run with its codes (no third attempt, no silent acceptance)", async () => {
    const { proof, sent } = await run((id) => (id === target ? { content: "not json" } : null));
    const held = `dependency_unavailable:${target}:g4-frac-obj4-quiz-followup`;
    expect(roleErrors(proof)).toEqual([`ASSESSMENT_DESIGNER#1:response_not_json:${target};${held}`, `ASSESSMENT_DESIGNER#2:response_not_json:${target};${held}`]);
    expect(sent.filter((s) => s.resourceId === target)).toHaveLength(2);
    expect(proof.result.status).toBe("FAILED");
  });
});

describe("C2 retry scope (Atlas REVISE 12-14): exact units only; stop, never replay, when unsafe or uncertain", () => {
  const ids = ["g4-frac-obj4-quiz", "g4-frac-obj4-quiz-followup", "g4-frac-obj4-transfer"];
  it("routes each typed bounded code to exactly the unit it names", () => {
    const plan = retryPlan([`response_not_json:${ids[0]}`, `schema_too_small@resources:${ids[2]};dependency_unavailable:${ids[0]}:${ids[1]}`], ids);
    expect(plan.stop).toBeNull(); // only the LAST attempt's failure is read
    expect(Object.fromEntries(plan.codesFor)).toEqual({ [ids[2]]: [`schema_too_small@resources:${ids[2]}`], [ids[1]]: [`dependency_unavailable:${ids[0]}:${ids[1]}`] });
  });
  it.each([
    ["unscoped code", "role_output_set_mismatch", "unassignable"],
    ["a code naming a unit outside this role", "schema_x@a:g4-frac-obj4-rubric", "unassignable"],
    ["free text (unsafe to route)", `the model said: answer is 3/4:${ids[0]}`, "unsafe_code"],
    ["provider settlement unknown", `provider_settlement_unknown:${ids[0]}`, "uncertain:provider_settlement_unknown"],
    ["budget refusal", "factory_budget_exhausted", "uncertain:factory_budget_exhausted"],
    ["one bad code among good ones", `response_not_json:${ids[0]};role_output_set_mismatch`, "unassignable"],
    ["no failure recorded", "", "no_failure_recorded"],
  ])("stops on %s", (_n, failure, stop) => {
    expect(retryPlan(failure ? [failure] : [], ids)).toEqual({ stop, codesFor: new Map() });
  });

  it("a late failure after earlier successes: only that unit (and its same-role dependent) is re-dispatched; successes are byte-identical", async () => {
    const baseline = await run();
    // The quiz passes the executor but fails the MANAGER's validateArtifact (wrong purpose): a scoped validation code.
    const blueprint = ar1();
    const quiz = unsealDraft(fixtureRoleDrafts(blueprint, "ASSESSMENT_DESIGNER", fixtureOptions).find((d) => d.id === target)!) as { payload: { definition: Record<string, unknown> } };
    quiz.payload.definition.purpose = "SUMMATIVE";
    const { proof, sent } = await run((id, attempt) => (id === target && attempt === 1 ? { content: JSON.stringify({ resources: [quiz] }) } : null));
    const errors = roleErrors(proof);
    expect(errors).toHaveLength(1);
    expect(errors[0].startsWith("ASSESSMENT_DESIGNER#1:"), errors[0]).toBe(true);
    expect(errors[0].slice("ASSESSMENT_DESIGNER#1:".length).split(";").every((c) => c.endsWith(`:${target}`) || c === `resource_dependency_missing:${target}:g4-frac-obj4-quiz-followup`), errors[0]).toBe(true);
    expect(errors[0]).toContain(`assessment_purpose_mismatch:${target}`);
    expect(errors[0].split(";").some((c) => c.endsWith(`:${target}:${target}`))).toBe(false); // never double-suffixed
    const dispatches = (id: string) => sent.filter((s) => s.resourceId === id).length;
    expect(sent.filter((s) => s.resourceId && briefOf(s).attempt === 2).map((s) => s.resourceId)).toEqual([target, "g4-frac-obj4-quiz-followup"]);
    for (const id of ["g4-frac-obj4-classwork", "g4-frac-obj4-homework", "g4-frac-obj4-retention", "g4-frac-obj4-transfer", "g4-frac-obj4-extension"]) {
      expect(dispatches(id), id).toBe(1);
      const a = proof.result.artifacts.find((x) => x.id === id)!, b = baseline.proof.result.artifacts.find((x) => x.id === id)!;
      expect(a.contentHash, id).toBe(b.contentHash);
    }
  });

  const target = "g4-frac-obj4-quiz";
  it("unknown usage settlement (transport fails after dispatch) stops the role: no retry dispatch, run FAILED", async () => {
    const { proof, sent } = await run((id) => (id === "g4-frac-obj4-retention" ? { throws: "socket hang up" } : null));
    expect(roleErrors(proof)).toEqual([
      "ASSESSMENT_DESIGNER#1:provider_settlement_unknown:g4-frac-obj4-retention",
      "ASSESSMENT_DESIGNER#2:factory_retry_stopped:uncertain:provider_settlement_unknown"]);
    expect(sent.filter((s) => s.resourceId && briefOf(s).attempt === 2)).toEqual([]);
    expect(sent.filter((s) => s.resourceId === "g4-frac-obj4-retention")).toHaveLength(1);
    expect(proof.result.status).toBe("FAILED");
  });
});
