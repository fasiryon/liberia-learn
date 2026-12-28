/**
 * The first paid lesson run (2026-12-25) stopped after two calls: the lesson writer was told to match a contract it was
 * never shown, and its second attempt repeated the first request word for word. The simulated writer of the rehearsal
 * already knew the shape, so no test could see it. These tests look at the REQUEST, not at a reply.
 */
import { describe, expect, it } from "vitest";
import { candidateLessonJsonSchema, parseCandidateLessonV2 } from "@/lib/curriculum/v2/parse";
import { generateCurriculumLessonV2, lessonRetryCodes } from "@/lib/curriculum/v2/pipeline";
import { LESSON_MAX_OUTPUT_TOKENS, PINNED_MODELS, outputTokenCeiling } from "@/lib/ai/pinnedCompletion";
import { readFileSync } from "node:fs";
import { buildGovernedOrder } from "@/lib/content-factory/v2/governedOrder";
import { FACTORY_ROLES } from "@/lib/content-factory/v2/blueprint";
import { runModelFactory } from "@/lib/content-factory/v2/modelExecutors";
import { mockProviders } from "./fixtures/factory/mockProviders";
import { ar1ReferenceLessonCandidate } from "./fixtures/factory/reference/ar1ReferenceLesson";
import { AR1_REFERENCE_AUTHORED } from "./fixtures/factory/reference/ar1ReferenceAuthored";
import { ar1ReferenceDocuments } from "./fixtures/factory/reference/ar1ReferenceDocuments";
import { ar1StructuralLessonCandidate } from "./fixtures/factory/ar1StructuralLesson";
import { TEACHING_BLOCK_REGISTRY } from "@/lib/learner-experience/teaching/registry";
import { V4_LIMITS, evaluateV4Standard } from "@/lib/curriculum/v4/standard";
import { BLOCK_RULES, MATH_PRACTICE_RULES, TIME_RULES, V4_REFUSAL_CODES } from "@/lib/curriculum/v2/lessonRules";
import { createHash } from "node:crypto";
import { GOLDEN_EXAMPLE_SHA256, GOLDEN_TEACHING_RULES, goldenGuidance } from "@/lib/curriculum/v2/goldenExample";
import { workedSceneShows } from "@/lib/content-factory/v2/completeness";
import { equations } from "@/lib/content-factory/v2/statements";
import { REVIEW_REPLY_RULES } from "@/lib/content-factory/v2/independentReview";

const ORDER = "curriculum/factory-orders/g4-fractions-obj4/order-ret3-ar1.json";
type Sent = { messages: { role: string; content: string }[] };
const context = { grade: 4, subject: "MATH", sourceBindingHash: "a".repeat(64), brief: { grade: 4, subject: "MATH" } } as never;
const ask = async (reply: string, previousRefusal?: string[]) => {
  const sent: Sent[] = [];
  const outcome = await generateCurriculumLessonV2({ context, assembly: "CANDIDATE_ONLY", ...(previousRefusal ? { previousRefusal } : {}),
    complete: async (options) => { sent.push(options as never); return { content: reply, model: "m" }; } });
  const text = sent[0].messages.at(-1)!.content;
  return { outcome, text, brief: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) };
};
const invented = JSON.stringify({ contract: "candidate-lesson-v2/1.1.0", title: "T", secretly: "the answer is 3/4", scenes: [{ id: "a", blocks: [] }] });

describe("the lesson writer is shown the exact shape it is judged on", () => {
  it("every field the parser requires is in the request, at every level", async () => {
    const { brief } = await ask(invented);
    const walk = (real: any, told: any, at: string): void => {
      for (const key of real.required ?? []) {
        expect(told.required, at).toContain(key); expect(told.properties, at).toHaveProperty(key);
      }
      for (const [key, child] of Object.entries<any>(real.properties ?? {})) if (key !== "teaching") walk(child, told.properties[key], `${at}.${key}`);
      if (real.items) walk(real.items, told.items, `${at}[]`);
      if (real.enum && !at.endsWith("contractVersion") && !at.endsWith("standard")) expect(told.enum, at).toEqual(real.enum);
    };
    walk(candidateLessonJsonSchema(), brief.candidateSchema, "$");
    expect(brief.candidateSchema.properties.contractVersion.const).toBe("candidate-lesson-v2/1.1.0");
    expect(brief.candidateSchema.required).toContain("instruction");
    expect(brief.candidateSchema.properties.scenes.items.required).toContain("teaching");
    expect(brief.shapeRules.join(" ")).toMatch(/candidateSchema.*compact JSON/s);
  });
  it("a writer that knows nothing but the request can build a lesson of the right shape", async () => {
    const { brief } = await ask(invented);
    const build = (s: any): unknown => {
      if (s.const !== undefined) return s.const;
      if (s.enum) return s.enum[0];
      if (s.oneOf ?? s.anyOf) return build((s.oneOf ?? s.anyOf)[0]);
      if (s.type === "object") return Object.fromEntries((s.required ?? []).map((k: string) => [k, build(s.properties[k])]));
      if (s.type === "array") return Array.from({ length: s.minItems ?? 0 }, () => build(s.items));
      if (s.type === "integer" || s.type === "number") return s.minimum ?? 1;
      if (s.type === "boolean") return true;
      return "a".repeat(Math.max(3, s.minLength ?? 1));
    };
    let code = "accepted"; let issues: readonly string[] = [];
    try { parseCandidateLessonV2(JSON.stringify(build(brief.candidateSchema))); } catch (e) { ({ code, issues } = e as { code: string; issues: string[] }); }
    expect({ code, issues }).not.toMatchObject({ code: "candidate_schema_invalid" });
  });
  it("only phases of this subject's pattern are offered", async () => {
    const { brief } = await ask(invented);
    expect(brief.candidateSchema.properties.scenes.items.properties.teaching.properties.phase.enum)
      .toEqual([...brief.pattern.map((p: { phase: string }) => p.phase), "ORIENT", "RETRIEVE", "ASSESS"]);
  });
  it("every rule that can refuse the lesson is said in the request; a new rule must be added here and there", async () => {
    const { text } = await ask(invented);
    const told: Record<string, string> = {
      age_band_mismatch: "ageBand is the brief", duplicate_id: "and unique", formative_key_unknown_option: "one of that item's options",
      misconception_objective_unknown: "only ids listed there", objective_unknown: "only ids listed there", objective_duplicate: "and unique",
      objective_required: "names at least one objective id", scene_too_long: "sceneBodyWordsBlocking", age_variant_too_long: "sceneBodyWordsBlocking",
      completion_mismatch: "completion follows interaction.kind", unsupported_interaction_without_fallback: "Use no other interaction kind",
      mastery_requires_assessment_handoff: "The last scene has type MASTERY_CHECK", assessment_handoff_outside_mastery: "The last scene has type MASTERY_CHECK",
      mastery_evidence_requires_assessment_handoff: "MASTERY_RESPONSE is only for", formative_key_outside_formative_scene: "SINGLE_CHOICE is allowed only",
      formative_items_require_formative_evidence: "with evidence.kind FORMATIVE_OBSERVATION", lab_launch_invalid: "labProposals is []", lab_scene_requires_lab_launch: "labProposals is []",
      lab_placement_invalid: "labProposals is []", assessment_request_unknown: "the one entry in assessmentRequests", assessment_request_unused: "the one entry in assessmentRequests",
      assessment_objective_unknown: "only ids listed there", assessment_misconception_unknown: "only ids listed there", evidence_not_collectable: "evidence.kind is NONE unless",
      evidence_objective_not_in_scene: "one of that scene's objectiveIds", evidence_misconception_unknown: "only ids listed there", evidence_response_unmapped: "one entry per item or prompt",
      misconception_unknown: "only ids listed there", dependency_unknown: "earlier scenes only", dependency_not_earlier: "earlier scenes only", tool_unknown: "tools.requested and tools.prohibited are []",
      tool_conflict: "tools.requested and tools.prohibited are []", text_alternative_insufficient: "at least 20 characters", offline_fallback_missing: "has a fallback",
      intro_not_first: "INTRO, if used, is the first scene", mastery_before_learning: "The last scene has type MASTERY_CHECK", instruction_after_mastery: "The last scene has type MASTERY_CHECK",
      no_learner_action: "GUIDED_PRACTICE", all_explanation_lesson: "GUIDED_PRACTICE", objective_not_taught: "Each objective has scenes",
    };
    const source = readFileSync("lib/curriculum/v2/validate.ts", "utf8");
    const codes = [...new Set([...source.matchAll(/\berror\([`"]([a-z0-9_]+)/g)].map((m) => m[1]))];
    expect(codes.length).toBeGreaterThan(30);
    expect(codes.filter((code) => !told[code])).toEqual([]);
    for (const code of codes) expect(text, code).toContain(told[code]);
  });
  it("every teaching-block and V4 rule is said too", async () => {
    const { brief } = await ask(invented);
    const read = (file: string, re: RegExp) => [...new Set([...readFileSync(file, "utf8").matchAll(re)].map((m) => m[1]))].sort();
    const block = [...read("lib/learner-experience/teaching/registry.ts", /\bat\("([a-z_]+)"\)/g), ...read("lib/learner-experience/teaching/models/geometry.ts", /problems\.push\("([a-z_]+)"\)/g)];
    expect(block.length).toBeGreaterThan(25);
    expect(block.filter((code) => !BLOCK_RULES.some((rule) => rule.codes.includes(code)))).toEqual([]);
    const offered = new Set(brief.blocks.map((b: { type: string }) => b.type));
    for (const { blocks, rule } of BLOCK_RULES) if (blocks.some((type) => offered.has(type))) expect(brief.blockRules.join("\n")).toContain(rule);
    expect(read("lib/curriculum/v4/standard.ts", /add\("(v4_[a-z_]+)", "(?:ERROR|BLOCKING)"/g)).toEqual([...V4_REFUSAL_CODES].sort());
    expect(brief.practiceRules).toEqual(MATH_PRACTICE_RULES);
  });
  it("the time rules are the registry's own numbers, and a lesson that keeps to them passes", async () => {
    expect((await ask(invented)).brief.timeRules).toEqual(TIME_RULES);
    const seconds = (type: string, block: unknown = {}) => TEACHING_BLOCK_REGISTRY[type as "CHECK"].seconds(block as never);
    const explained: [string, number][] = [["WORKED_SOLUTION", seconds("WORKED_SOLUTION", { steps: [1] })], ["STEP_REVEAL", seconds("STEP_REVEAL", { steps: [1] })], ["CALLOUT", seconds("CALLOUT")], ["EQUATION", seconds("EQUATION")],
      ["FRACTION_MODEL", seconds("FRACTION_MODEL", { interaction: "NONE" })], ["ARRAY_MODEL", seconds("ARRAY_MODEL", {})], ["FRACTION_EQUIVALENCE", seconds("FRACTION_EQUIVALENCE")]];
    const active: [string, number][] = [["NUMERIC_RESPONSE", seconds("NUMERIC_RESPONSE", { parts: [1] })], ["CHECK", seconds("CHECK", { items: [1] })], ["MISTAKE_ANALYSIS", seconds("MISTAKE_ANALYSIS")],
      ["FRACTION_NUMBER_LINE", seconds("FRACTION_NUMBER_LINE")], ["FRACTION_COMPARE", seconds("FRACTION_COMPARE")], ["SORT", seconds("SORT", { cards: [1] })]];
    for (const [rows, rule, practice] of [[explained, TIME_RULES[1], false], [active, TIME_RULES[2], true]] as const) for (const [type, count] of rows) {
      expect(TEACHING_BLOCK_REGISTRY[type as "CHECK"].engagement === "PRACTICE", type).toBe(practice);
      expect(rule, type).toMatch(new RegExp(`${type} ${count}\\b|\\b${count}(?: seconds)? for (?:a|an|each) ${type}\\b`));
    }
    expect([seconds("FRACTION_MODEL", { interaction: "EXPLORE" }), seconds("ARRAY_MODEL", { adjustable: true })]).toEqual([60, 60]);
    const share = (wordsPerScene: number) => {
      const lesson = structuredClone(ar1ReferenceLessonCandidate()) as Record<string, any>;
      for (const scene of lesson.scenes) scene.content = { body: Array.from({ length: wordsPerScene }, () => "word").join(" ") };
      return evaluateV4Standard(lesson as never, { subject: "MATH", grade: 4 }).balance.activityShare;
    };
    expect(share(40)).toBeGreaterThanOrEqual(V4_LIMITS.activityShareMin);
    expect(share(100)).toBeLessThan(V4_LIMITS.activityShareMin); // why the rule has to be said: 100 words is under the stated word limit
  });
  it("the accepted lesson is shown as the model, exactly as it was accepted, and it passes the rules it sits beside", async () => {
    const { brief } = await ask(invented);
    const raw = readFileSync("curriculum/factory-v4/drafts/4.0.0-schoolday-primary-math.2-draft.1/g4-math-three-digit-products/candidate.json", "utf8").replace(/\r\n/g, "\n");
    expect(createHash("sha256").update(raw).digest("hex")).toBe(GOLDEN_EXAMPLE_SHA256);
    expect(brief.acceptedExample.lesson).toEqual(JSON.parse(raw, (key, value) => key === "formativeKey" ? undefined : value)); expect(JSON.stringify(brief.acceptedExample.lesson)).not.toContain("formativeKey"); expect(brief.acceptedExample.note).toMatch(/Do not copy/);
    expect(brief.teachingQuality).toEqual(GOLDEN_TEACHING_RULES);
    expect(evaluateV4Standard(parseCandidateLessonV2(raw) as never, { subject: "MATH", grade: 4 }).balance.activityShare).toBeGreaterThanOrEqual(V4_LIMITS.activityShareMin);
    expect(goldenGuidance("SCIENCE", 4)).toEqual({}); expect(goldenGuidance("MATHEMATICS", 9)).toEqual({});
  });
  it("the reference lesson fits the shape that is sent", () => {
    expect(() => parseCandidateLessonV2(JSON.stringify(ar1StructuralLessonCandidate()))).not.toThrow();
  });
});

describe("a second attempt is told why the first was refused", () => {
  it("names the faults and their places, and none of the refused text", async () => {
    const { outcome } = await ask(invented);
    if (outcome.status !== "REJECTED") throw new Error("expected a refusal");
    expect(outcome.retryCodes).toEqual(expect.arrayContaining(["candidate_schema_invalid", "schema_invalid_type@estimatedMinutes", "schema_invalid_type@scenes.0.title"]));
    const second = await ask(invented, [...outcome.retryCodes!]);
    expect(second.brief.previousRefusal.codes).toEqual(outcome.retryCodes);
    expect(second.text).not.toMatch(/secretly|the answer is/);
  });
  it("a faulty teaching block is named with its rule and place; an ordinary word that looks like an address with its scene", async () => {
    const codesOf = (change: (lesson: Record<string, any>) => void) => {
      const lesson = structuredClone(ar1ReferenceLessonCandidate()) as Record<string, any>; change(lesson);
      try { parseCandidateLessonV2(JSON.stringify(lesson)); return []; } catch (e) { return lessonRetryCodes((e as { retryCodes: string[] }).retryCodes); }
    };
    const set = (lesson: Record<string, any>, block: unknown) => { lesson.scenes[4].teaching.blocks = [block]; };
    const model = { type: "FRACTION_MODEL", id: "bar", representation: "BAR", parts: 4, shaded: 5, caption: "Four parts.", interaction: "NONE" };
    expect(codesOf((l) => set(l, model))).toEqual(["fraction_shaded_exceeds_parts@scenes.4.teaching.blocks.0"]);
    expect(codesOf((l) => set(l, { ...model, shaded: 3, theAnswerIsSix: 1 }))).toEqual(["block_schema_unknown_field@scenes.4.teaching.blocks.0"]);
    expect(codesOf((l) => set(l, { ...model, shaded: "three" }))).toEqual(["block_schema_wrong_type_or_value@scenes.4.teaching.blocks.0.shaded"]);
    expect(codesOf((l) => { l.scenes[2].content.body = "Look at the data: 3 of 4."; })).toEqual(["url_forbidden@scenes.2"]);
    expect(lessonRetryCodes(["schema_invalid_type@scenes.0.theAnswerIsSix"])).toEqual(["schema_invalid_type@scenes.0.field"]);
  });
  it("a first attempt carries no refusal", async () => expect((await ask(invented)).brief).not.toHaveProperty("previousRefusal"));
  it("text a generator wrote never travels in a code", () => {
    expect(lessonRetryCodes(["v4_hints_in_independent_phase:try-it", "v4_x:the answer is 3/4", "The answer is 3/4", "authority_field_forbidden:$.answer is 6"], ["intro", "try-it"]))
      .toEqual(["v4_hints_in_independent_phase@scenes.1", "v4_x", "validation_failed_unlisted", "authority_field_forbidden"]);
  });
});

describe("a worked example is read as a learner reads it", () => {
  const scene = (body: string, blocks: unknown[] = []) => ({ id: "w", purpose: "MODEL_WORKED_EXAMPLE", title: "Worked example", learnerAction: "Follow.", content: { body }, interaction: { kind: "NONE" }, hints: [], teaching: { blocks } }) as never;
  const groups = "Find 3/5 of 10 shells. Make 5 equal groups.";
  const block = (...steps: [string, string?][]) => [{ type: "WORKED_SOLUTION", id: "b", problem: "Find 3/5 of 10 shells", steps: steps.map(([text, tex]) => ({ text, ...(tex ? { tex } : {}) })) }];
  it("reads 'groups of' with giving or making as the sum it is", () => {
    for (const verb of ["giving", "making", "gives"]) {
      expect(equations(`Take 3 groups of 2, ${verb} 6 shells.`)).toEqual([expect.objectContaining({ holds: true })]);
      expect(equations(`Take 3 groups of 2, ${verb} 5 shells.`)).toEqual([expect.objectContaining({ holds: false })]);
    }
    expect(workedSceneShows("EQUAL_GROUPS", scene(`${groups} Each group has 2 shells. Take 3 groups of 2, giving 6 shells. So 3/5 of 10 is 6.`))).toBe(true);
  });
  it("accepts other true ways to say a step, and refuses the same words with a wrong number", () => {
    const base = `${groups} 10 \u00f7 5 = 2. Take 3 groups. So 3/5 of 10 is 6.`;
    const shows = (more: string) => workedSceneShows("EQUAL_GROUPS", scene(`${base} ${more}`));
    expect(shows("")).toBe(true);
    for (const [right, wrong] of [["Take 3 groups of 2, which makes 6.", "Take 3 groups of 2, which makes 7."], ["Take 3 groups of 2 and count 6 shells.", "Take 3 groups of 2 and count 5 shells."],
      ["5 groups of 2 make the 10 shells we had.", "5 groups of 2 make the 11 shells we had."], ["3 groups of 2 is the same as 3 \u00d7 2 = 6.", "3 groups of 2 is the same as 3 + 2 = 6."],
      ["So the total is 10.", "So the total is 9."], ["So each child gets 2 shells.", "So each child gets 3 shells."], ["So the whole set has 10 shells.", "So the whole set has 7 shells."]]) {
      expect(shows(right), right).toBe(true); expect(shows(wrong), wrong).toBe(false);
    }
    const counted = (more: string) => workedSceneShows("SELECTED_OVER_TOTAL", scene(`There are 7 cups. 2 are blue. So the fraction that is blue is 2/7. ${more}`));
    for (const [right, wrong] of [["So 2/7 of the cups are blue.", "So 2/5 of the cups are blue."], ["So 5/7 of the cups are green.", "So 4/7 of the cups are green."], ["So the whole set is 7/7.", "So the whole set is 7/8."], ["So the total is 7.", "So the total is 9."]]) {
      expect(counted(right), right).toBe(true); expect(counted(wrong), wrong).toBe(false);
    }
    for (const form of ["to make 6 shells", "for a total of 6", "so you have 6 shells", "or 6 shells", "that is 6"]) expect(shows(`Take 3 groups of 2, ${form}.`), form).toBe(true);
    for (const denied of ["3 groups of 2 is not 6.", "3 groups of 2 is more than 6.", "3 groups of 2 and count 2 shells.", "3 groups of 2 is half of 6.", "3 groups of 2 is double 6.", "3 groups of 2 plus 6.", "3 groups of 2 is hardly 6.",
      "3 groups of 2 and 3 more make 6.", "3 groups of 2 less 2, make 6.", "Take 3 groups of 2 away from 6 to get 2.", "3 groups of 2 never make 6.", "3 groups of 2 and count 6 more."]) expect(shows(denied), denied).toBe(false);
  });
  it("does not read a title and the next line as one sentence", () => {
    const own = (title: string, body: string, blocks: unknown[] = []) => ({ ...(scene(body, blocks) as object), title }) as never;
    const steps = "Make 5 equal groups. Each group has 2 shells. Take 3 groups. So 3/5 of 10 is 6.";
    expect(workedSceneShows("EQUAL_GROUPS", own("Find 3/5 of 10 shells", steps))).toBe(true);
    expect(workedSceneShows("EQUAL_GROUPS", own("Find 3/5 of 10 shells", steps.replace("is 6", "is 5")))).toBe(false);
    expect(workedSceneShows("EQUAL_GROUPS", own("Shells", "Take 3 groups. So 3/5 of 10 is 6.", block(["Make 5 equal groups."], ["Share", "10 \\div 5 = 2"])))).toBe(true);
  });
  it("takes nothing from another problem's block, and always counts a false sum in a block", () => {
    const body = `${groups} Take 3 groups. So 3/5 of 10 is 6.`;
    const other = [{ type: "WORKED_SOLUTION", id: "b", problem: "Share 8 among 4", steps: [{ text: "Share", tex: "8 \\div 4 = 2" }] }];
    expect(workedSceneShows("EQUAL_GROUPS", scene(body, other))).toBe(false);
    const full = `${groups} Each group has 2 shells. Take 3 groups. So 3/5 of 10 is 6.`;
    expect(workedSceneShows("EQUAL_GROUPS", scene(full))).toBe(true);
    expect(workedSceneShows("EQUAL_GROUPS", scene(full, block(["Take 3 groups", "3 \\times 2 = 7"])))).toBe(false);
  });
  it("counts the scene's own worked-example block, and never one that is wrong", () => {
    const body = `${groups} Take 3 groups. So 3/5 of 10 is 6.`;
    expect(workedSceneShows("EQUAL_GROUPS", scene(body))).toBe(false);
    expect(workedSceneShows("EQUAL_GROUPS", scene(body, block(["Share", "10 \\div 5 = 2"], ["Take 3 groups", "3 \\times 2 = 6"])))).toBe(true);
    expect(workedSceneShows("EQUAL_GROUPS", scene(body, block(["Share", "10 \\div 5 = 2"], ["Take 3 groups", "3 \\times 2 = 7"])))).toBe(false);
    expect(workedSceneShows("EQUAL_GROUPS", scene(body, block(["Share", "10 \\div 5 = 2"], ["The answer is 4"])))).toBe(false);
  });
});

describe("inside the factory, a refused lesson changes the second request", () => {
  const run = async (spoil: (lesson: Record<string, any>) => unknown, outputTokens = 1) => {
    const { blueprint } = buildGovernedOrder({ orderPath: ORDER, repositoryCommit: "0".repeat(40), orderBytes: readFileSync(ORDER, "utf8") });
    const roleProviders = Object.fromEntries(FACTORY_ROLES.map((r) => [r, r === "INDEPENDENT_QUALITY_REVIEWER" ? "anthropic" : "openai"])) as never;
    const lessons: string[] = [], reviews: string[] = [], keys: string[] = [], turns: { role: string; content: string }[][] = [], everyRequest: { key: string; body: string }[] = [];
    const fixture = mockProviders(blueprint, { authored: AR1_REFERENCE_AUTHORED, lessonCandidate: ar1ReferenceLessonCandidate() as never, documents: ar1ReferenceDocuments(blueprint) } as never);
    const complete = (async (req: any) => {
      const key = req.aiUsage?.promptKey ?? ""; keys.push(key); everyRequest.push({ key, body: JSON.stringify(req.messages) });
      const text = (key === "curriculum.v2.lesson" ? req.messages[1] : req.messages.at(-1)).content as string;
      if (key.startsWith("factory.factory.p2b") || key.startsWith("factory.p2b")) reviews.push(text);
      if (key !== "curriculum.v2.lesson") return (fixture as (r: unknown) => Promise<unknown>)(req);
      lessons.push(text); turns.push(req.messages.slice(2));
      const lesson = structuredClone(ar1ReferenceLessonCandidate()) as Record<string, any>;
      const content = JSON.stringify(lessons.length === 1 ? spoil(lesson) : lesson);
      return { content, model: PINNED_MODELS.openai.model, tier: "smart", inputTokens: 1, outputTokens, estimatedCostUSD: 0, latencyMs: 1 };
    }) as never;
    const proof = await runModelFactory({ manifestProvenance: "FIXTURE", refuseIncompleteLesson: true, blueprint, roleProviders, critiqueProvider: "anthropic", recordedAt: "2026-12-25T00:00:00.000Z",
      complete, budget: { usd: 25, tokens: 6_000_000, calls: 39, maxOutputTokens: 8000, lessonMaxOutputTokens: LESSON_MAX_OUTPUT_TOKENS } });
    return { proof, lessons, reviews, keys, turns, everyRequest, codes: lessons[1] ? (JSON.parse(lessons[1].slice(lessons[1].indexOf("{"), lessons[1].lastIndexOf("}") + 1)).previousRefusal?.codes ?? []) as string[] : [] };
  };
  it("a wrong format is named, and the corrected second lesson is accepted", async () => {
    const { proof, lessons, codes } = await run((lesson) => { delete lesson.estimatedMinutes; return lesson; });
    expect(lessons).toHaveLength(2); expect(lessons[1]).not.toBe(lessons[0]);
    expect(codes).toContain("schema_invalid_type@estimatedMinutes");
    expect(proof.result.events.some((e) => e.role === "LESSON_AUTHOR" && e.status === "SUCCEEDED")).toBe(true);
  });
  it("a lesson that is readable but fails a later check is named too", async () => {
    const { lessons, codes } = await run((lesson) => { for (const s of lesson.scenes) if (s.purpose === "INDEPENDENT_PRACTICE") s.pedagogy.scaffoldLevel = "FULL"; return lesson; });
    expect(lessons).toHaveLength(2); expect(codes).toContain("instructional_fading_missing");
  });
  it("the order's own lesson rules are checked before anything else is paid for", async () => {
    const { lessons, codes, keys } = await run((lesson) => { for (const s of lesson.scenes) if (s.pedagogy) s.pedagogy.representation = "ABSTRACT"; return lesson; });
    expect(lessons).toHaveLength(2); expect(codes.some((c) => c.startsWith("lesson_concrete_pictorial_and_abstract"))).toBe(true);
    expect(keys.slice(0, 2)).toEqual(["curriculum.v2.lesson", "curriculum.v2.lesson"]);
  });
  it("the second attempt gets its own lesson back to correct, and is told which piece of a worked example is missing", async () => {
    let first = "";
    const { lessons, codes, turns } = await run((lesson) => {
      for (const s of lesson.scenes) if (s.purpose === "MODEL_WORKED_EXAMPLE" && /equal groups/i.test(JSON.stringify(s.content))) s.content.body = s.content.body.replace(/equal groups/gi, "piles");
      for (const s of lesson.scenes) if (s.purpose === "MODEL_WORKED_EXAMPLE") { delete s.teaching.blocks[0].problem; s.teaching.blocks = s.teaching.blocks.filter((b: { type: string }) => b.type !== "WORKED_SOLUTION"); s.interaction.steps = s.interaction.steps?.map((x: Record<string, string>) => ({ ...x, description: x.description.replace(/equal groups/gi, "piles"), label: x.label.replace(/equal groups/gi, "piles") })); s.content.keyPoints = s.content.keyPoints?.map((x: string) => x.replace(/equal groups/gi, "piles")); }
      first = JSON.stringify(lesson); return lesson;
    });
    expect(lessons).toHaveLength(2); expect(turns[0]).toEqual([]);
    expect(turns[1].map((m) => m.role)).toEqual(["assistant", "user"]); expect(turns[1][0].content).toBe(first);
    expect(codes.some((c) => /^lesson_method_d2_add_the_words_b_equal_groups@scenes\.\d+$/.test(c)), codes.join()).toBe(true);
  });
  it("a refused lesson, with its answer keys, goes back only to its own writer", async () => {
    const mark = "Refused draft mark 7Q";
    const { everyRequest } = await run((lesson) => { lesson.title = mark; delete lesson.estimatedMinutes; return lesson; });
    expect(everyRequest.length).toBeGreaterThan(5);
    expect(everyRequest.flatMap((r, i) => r.body.includes(mark) ? [`${i}:${r.key}`] : [])).toEqual(["1:curriculum.v2.lesson"]);
  });
  it("a lesson as long as our longest is not cut off, and only the lesson may be that long", async () => {
    const { proof, lessons } = await run((lesson) => lesson, 12_000);
    expect(lessons).toHaveLength(1);
    const limits = new Map(proof.transcript.map((t) => [t.request.aiUsage!.promptKey, t.request.maxTokens]));
    expect([...limits].filter(([, limit]) => limit !== 8000)).toEqual([["curriculum.v2.lesson", LESSON_MAX_OUTPUT_TOKENS]]);
    expect(outputTokenCeiling("factory.v2.assessment_designer")).toBe(8000);
  });
  it("every academic reviewer is told the form its reply is checked against", async () => {
    const { reviews } = await run((lesson) => lesson);
    expect(reviews).toHaveLength(3);
    for (const text of reviews) expect(text).toContain(JSON.stringify(REVIEW_REPLY_RULES[1]));
  });
});
