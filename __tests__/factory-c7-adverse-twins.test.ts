/**
 * C7 ADVERSE TWINS (T2 D4 ruling 12-14): the reference package (real factory path, provenance FIXTURE) is COMPLETE under
 * every C5 check composed by packageCompleteness(); each twin drops ONE required element and must be refused with that
 * element's code. A REFER-only twin proves REFER alone blocks COMPLETE (owner D4). The last block (T1 wiring 12-15)
 * asserts BOTH eligibility gates are blocked for every twin, through the exact functions the production paths call.
 */
import { describe, expect, it } from "vitest";
import { packageCompleteness, type PackageArtifact } from "@/lib/content-factory/v2/packageCompleteness";
import { runReference } from "./fixtures/factory/reference/runReference";
import { AR1_REQUIRED_TERMS } from "./fixtures/factory/reference/ar1LessonScenes";
import { lessonRequirementsOf, loadOrderRules } from "@/lib/content-factory/v2/orderRules";
import { liveEligibleWith, packageCompletenessStage, packageVerdict } from "@/lib/content-factory/v2/resourceCompleteness";
import { finalizeRunAdmission, REQUIRED_RUN_STAGES } from "@/lib/content-factory/v2/safetyEnforcers";

const LESSON_REQ = { requiredTerms: AR1_REQUIRED_TERMS, minWorkedExamples: 2, minGuidedAttempts: 2, methods: [
  { methodId: "D1", check: "SELECTED_OVER_TOTAL" as const, minWorkedExamples: 1, minGuidedAttempts: 1 },
  { methodId: "D2", check: "EQUAL_GROUPS" as const, minWorkedExamples: 1, minGuidedAttempts: 1 }] };
type Art = PackageArtifact & { payload: Record<string, unknown> & { kind: string } };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

const base = (async () => {
  const { blueprint, proof } = await runReference();
  return { blueprint, artifacts: proof.result.artifacts as unknown as Art[] };
})();
const evaluate = async (edit: (a: Art[]) => Art[] = (a) => a, opts: { lesson?: typeof LESSON_REQ | null } = {}) => {
  const { blueprint, artifacts } = await base;
  return packageCompleteness({ resources: blueprint.resources, version: blueprint.version, artifacts: edit(clone(artifacts)),
    planStatements: blueprint.objectives.map((o) => o.statement), governedMisconceptionIds: new Set(blueprint.misconceptions.map((m) => m.id)),
    ...(opts.lesson === null ? {} : { lesson: opts.lesson ?? LESSON_REQ }) });
};
const onResource = (id: string, f: (p: Record<string, unknown>) => void) => (a: Art[]) => a.map((x) => { if (x.id === id) f(x.payload); return x; });
const lessonScenes = (f: (s: Record<string, unknown>[]) => Record<string, unknown>[]) =>
  onResource("g4-frac-obj4-lesson", (p) => { const c = p.candidate as { scenes: Record<string, unknown>[] }; c.scenes = f(c.scenes); });
const deepReplace = (v: unknown, re: RegExp, by: string): unknown => typeof v === "string" ? v.replace(re, by)
  : Array.isArray(v) ? v.map((x) => deepReplace(x, re, by)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepReplace(x, re, by)])) : v;
const refused = (r: Awaited<ReturnType<typeof evaluate>>, resourceId: string, evidence: string | RegExp) => {
  expect(r.packageComplete).toBe(false);
  expect(r.resources[resourceId]?.complete).toBe(false);
  const ev = r.findings.filter((f) => f.resourceId === resourceId).map((f) => `${f.rule}:${f.result}:${f.evidence}`);
  expect(ev.some((e) => typeof evidence === "string" ? e.includes(evidence) : evidence.test(e)), `${resourceId}: ${ev.join(" | ")}`).toBe(true);
};

// ─── T2 M1 REVISE (12-17): per-method lesson twins. Numbers are swapped consistently, so each copy is a CORRECT example
// of its own method: only the method a scene's arithmetic shows can count, never its id, title or position. ──────────
const swapNums = (v: unknown, map: Record<string, string>): unknown => typeof v === "string" ? v.replace(new RegExp(`\\b(${Object.keys(map).join("|")})\\b`, "g"), (m) => map[m])
  : Array.isArray(v) ? v.map((x) => swapNums(x, map)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "id" ? x : swapNums(x, map)])) : v;
type Scene = Record<string, unknown>;
const byId = (scenes: Scene[], id: string) => scenes.find((x) => x.id === id)!;
/** D1 twice, no D2: the D2 worked example and guided attempt replaced by consistent D1 copies (9 caps/2 -> 11/5; 8/5 -> 12/7). */
const D1_ONLY = lessonScenes((scenes) => scenes.map((x) =>
  x.id === "s3-d2" ? { ...(swapNums(clone(byId(scenes, "s2-d1")), { "9": "11", "2": "5" }) as Scene), id: "s3-d1-again", pedagogy: x.pedagogy }
  : x.id === "s6-guided-d2" ? { ...(swapNums(clone(byId(scenes, "s5-guided-d1")), { "8": "12", "5": "7", "3": "5" }) as Scene), id: "s6-guided-d1-again", pedagogy: x.pedagogy } : x));
/**
 * The mirror, D2 twice and no D1: 3/4 of 8 = 6 -> 3/4 of 16 = 12; 3/5 of 10 = 6 -> 4/5 of 15 = 12 (options stay distinct).
 * Numbers avoid every live quiz/homework item, or the example-independence check would refuse the twin as well.
 */
const D2_ONLY = lessonScenes((scenes) => scenes.map((x) =>
  x.id === "s2-d1" ? { ...(swapNums(clone(byId(scenes, "s3-d2")), { "8": "16", "2": "4", "6": "12" }) as Scene), id: "s2-d2-again", pedagogy: x.pedagogy }
  : x.id === "s5-guided-d1" ? { ...(swapNums(clone(byId(scenes, "s6-guided-d2")), { "3": "4", "10": "15", "2": "3", "6": "12" }) as Scene), id: "s5-guided-d2-again", pedagogy: x.pedagogy } : x));
/** A relabelled duplicate: a D1 example under the D2 scene's id and title. The label claims D2; the arithmetic shows D1. */
const RELABELLED = lessonScenes((scenes) => scenes.map((x) =>
  x.id === "s3-d2" ? { ...(swapNums(clone(byId(scenes, "s2-d1")), { "9": "12", "2": "7" }) as Scene), id: x.id, title: x.title, learnerAction: x.learnerAction, pedagogy: x.pedagogy } : x));
/** A falsified D2 worked example: same picture and method words, wrong result (3/4 of 8 stated as 5). */
const FALSIFIED_D2 = lessonScenes((scenes) => scenes.map((x) => x.id === "s3-d2" ? deepReplace(clone(x), /\b3 × 2 = 6\. So 3\/4 of 8 is 6\b/g, "3 × 2 = 5. So 3/4 of 8 is 5") as Scene : x));
const METHOD_TWINS: [string, (a: Art[]) => Art[], RegExp[]][] = [
  ["D1 only (no D2)", D1_ONLY, [/method D2: 0 verified worked examples/, /method D2: 0 verified guided responses/]],
  ["D2 only (no D1)", D2_ONLY, [/method D1: 0 verified worked examples/, /method D1: 0 verified guided responses/]],
  ["relabelled duplicate (D1 under the D2 label)", RELABELLED, [/method D2: 0 verified worked examples/]],
  ["falsified D2 result", FALSIFIED_D2, [/method D2: 0 verified worked examples/]],
];

describe("C7 adverse twins: one required element dropped -> not COMPLETE", () => {
  it("the untouched reference package is COMPLETE under every composed C5 check (FIXTURE, not a generation)", async () => {
    const r = await evaluate();
    expect(r.findings.map((f) => `${f.resourceId}:${f.rule}:${f.result}:${f.evidence}`)).toEqual([]);
    expect(Object.keys(r.resources)).toHaveLength(11);
    expect(r.packageComplete).toBe(true);
  });

  it("each of the 11 planned resources, when absent, is refused (absence is never an empty success)", async () => {
    const { blueprint } = await base;
    for (const res of blueprint.resources) refused(await evaluate((a) => a.filter((x) => x.id !== res.id)), res.id, "planned resource not generated");
  });

  it("lesson: each of the five phases dropped", async () => {
    const drop = (pred: (s: Record<string, unknown>) => boolean) => lessonScenes((s) => s.filter((x) => !pred(x)));
    const L = "g4-frac-obj4-lesson";
    refused(await evaluate(drop((s) => ["ACTIVATE_PRIOR_KNOWLEDGE", "CHECK_UNDERSTANDING", "REVIEW"].includes(String(s.purpose)))), L, "phase missing: retrieval");
    refused(await evaluate(drop((s) => ["MODEL_WORKED_EXAMPLE", "EXPLAIN_CONCEPT"].includes(String(s.purpose)))), L, "phase missing: explicit-teaching");
    refused(await evaluate(drop((s) => s.purpose === "GUIDED_PRACTICE")), L, "phase missing: guided-practice");
    refused(await evaluate(drop((s) => s.purpose === "INDEPENDENT_PRACTICE")), L, "phase missing: independent-work");
    refused(await evaluate(drop((s) => s.purpose === "ASSESS_MASTERY" || (s.interaction as { kind: string }).kind === "ASSESSMENT_HANDOFF")), L, "phase missing: quiz-handoff");
  });

  it("lesson: each required term removed", async () => {
    const swap: Record<string, string> = { selected: "picked", total: "all of them", numerator: "top number", denominator: "bottom number", "equal groups": "piles" };
    for (const term of AR1_REQUIRED_TERMS) {
      const re = new RegExp(`\\b${term.replace(/ /g, "\\s+")}\\b`, "gi");
      refused(await evaluate(onResource("g4-frac-obj4-lesson", (p) => { p.candidate = deepReplace(p.candidate, re, swap[term]); })), "g4-frac-obj4-lesson", `term not taught before guided practice: ${term}`);
    }
  });

  it("lesson: one worked example, one guided attempt, the summary and the pictorial stage each dropped", async () => {
    const L = "g4-frac-obj4-lesson";
    refused(await evaluate(lessonScenes((s) => s.filter((x) => x.id !== "s3-d2"))), L, "1 distinct worked examples, 2 required");
    refused(await evaluate(lessonScenes((s) => s.filter((x) => x.id !== "s6-guided-d2"))), L, "1 answerable guided attempts, 2 required");
    refused(await evaluate(lessonScenes((s) => s.filter((x) => x.id !== "s8-summary"))), L, "no summary after practice");
    refused(await evaluate(lessonScenes((s) => s.map((x) => (x.pedagogy as { representation?: string } | undefined)?.representation === "PICTORIAL"
      ? { ...x, pedagogy: { ...(x.pedagogy as object), representation: "ABSTRACT" } } : x))), L, "concrete, pictorial and abstract representations are all required");
  });

  it("each of the 7 assessments with a scoring spec dropped", async () => {
    const { artifacts } = await base;
    const ids = artifacts.filter((a) => a.payload.kind === "ASSESSMENT").map((a) => a.id);
    expect(ids).toHaveLength(7);
    for (const id of ids) refused(await evaluate(onResource(id, (p) => { (p.specs as unknown[]).shift(); })), id, /SCORING_UNMATCHED|KEY_INVALID|ITEM_INCOMPLETE|EMPTY_REQUIRED/);
  });

  it("each of the 3 documents with its sections emptied; the answer key with its quiz reference dropped", async () => {
    for (const id of ["g4-frac-obj4-teacher-guide", "g4-frac-obj4-answer-key", "g4-frac-obj4-rubric"])
      refused(await evaluate(onResource(id, (p) => { p.sections = []; })), id, "EMPTY_REQUIRED");
    refused(await evaluate(onResource("g4-frac-obj4-answer-key", (p) => { p.references = []; })), "g4-frac-obj4-answer-key", /REF_UNRESOLVED|EMPTY_REQUIRED/);
  });

  it("lesson requirements not supplied: the check did not run, so the lesson is refused, not passed", async () => {
    refused(await evaluate(undefined, { lesson: null }), "g4-frac-obj4-lesson", "lesson completeness not run");
  });

  it("an artifact nobody planned blocks the package", async () => {
    const r = await evaluate((a) => [...a, { ...clone(a[0]), id: "g4-frac-obj4-unplanned" }]);
    expect(r.packageComplete).toBe(false);
    expect(r.findings.some((f) => f.resourceId === "g4-frac-obj4-unplanned" && f.result === "REJECT")).toBe(true);
  });

  it("T2 M1 REVISE: each method needs its own verified worked model and guided response (D1-only, D2-only, relabelled, falsified)", async () => {
    for (const [name, edit, evidence] of METHOD_TWINS) {
      const r = await evaluate(edit);
      for (const e of evidence) refused(r, "g4-frac-obj4-lesson", e);
      // The twin is refused ONLY for the per-method requirement: every other lesson check still passes on it.
      const other = r.findings.filter((f) => f.resourceId === "g4-frac-obj4-lesson" && !/^method D[12]:/.test(f.evidence));
      expect(JSON.stringify(other.map((f) => `${f.rule}:${f.path}:${f.evidence}`)), name).toBe("[]");
    }
  });

  it("T2 M1 REVISE: without per-method requirements the D1-only twin is not caught (the rules carry the requirement, not code)", async () => {
    const { methods: _m, ...countOnly } = LESSON_REQ;
    expect((await evaluate(D1_ONLY, { lesson: countOnly as typeof LESSON_REQ })).resources["g4-frac-obj4-lesson"].complete).toBe(true);
  });

  it("REFER-only: a deferral in the teacher guide blocks COMPLETE with no REJECT anywhere (owner D4)", async () => {
    const r = await evaluate(onResource("g4-frac-obj4-teacher-guide", (p) => {
      const s = p.sections as { heading: string; text: string }[];
      s[s.length - 1] = { ...s[s.length - 1], text: `${s[s.length - 1].text}\nExtra practice sheets will be provided later.` };
    }));
    expect(r.findings.length).toBeGreaterThan(0);
    expect(r.findings.every((f) => f.result === "REFER")).toBe(true);
    expect(r.resources["g4-frac-obj4-teacher-guide"]).toMatchObject({ complete: false });
    expect(r.packageComplete).toBe(false);
  });

});

describe("both eligibility gates blocked for every twin (T1 gate wiring, CoS 12-15)", () => {
  const L = "g4-frac-obj4-lesson";
  const drop = (pred: (s: Record<string, unknown>) => boolean) => lessonScenes((s) => s.filter((x) => !pred(x)));
  const swap: Record<string, string> = { selected: "picked", total: "all of them", numerator: "top number", denominator: "bottom number", "equal groups": "piles" };
  const twins = async (): Promise<[string, (a: Art[]) => Art[], boolean][]> => {
    const { blueprint, artifacts } = await base;
    const lastSection = (p: Record<string, unknown>) => { const s = p.sections as { heading: string; text: string }[];
      s[s.length - 1] = { ...s[s.length - 1], text: `${s[s.length - 1].text}\nExtra practice sheets will be provided later.` }; };
    return [
      ...blueprint.resources.map((r): [string, (a: Art[]) => Art[], boolean] => [`absent ${r.id}`, (a) => a.filter((x) => x.id !== r.id), true]),
      ["phase retrieval", drop((s) => ["ACTIVATE_PRIOR_KNOWLEDGE", "CHECK_UNDERSTANDING", "REVIEW"].includes(String(s.purpose))), true],
      ["phase explicit-teaching", drop((s) => ["MODEL_WORKED_EXAMPLE", "EXPLAIN_CONCEPT"].includes(String(s.purpose))), true],
      ["phase guided-practice", drop((s) => s.purpose === "GUIDED_PRACTICE"), true],
      ["phase independent-work", drop((s) => s.purpose === "INDEPENDENT_PRACTICE"), true],
      ["phase quiz-handoff", drop((s) => s.purpose === "ASSESS_MASTERY" || (s.interaction as { kind: string }).kind === "ASSESSMENT_HANDOFF"), true],
      ...AR1_REQUIRED_TERMS.map((term): [string, (a: Art[]) => Art[], boolean] => [`term ${term}`,
        onResource(L, (p) => { p.candidate = deepReplace(p.candidate, new RegExp(`\\b${term.replace(/ /g, "\\s+")}\\b`, "gi"), swap[term]); }), true]),
      ["second worked example", lessonScenes((s) => s.filter((x) => x.id !== "s3-d2")), true],
      ["second guided attempt", lessonScenes((s) => s.filter((x) => x.id !== "s6-guided-d2")), true],
      ["summary", lessonScenes((s) => s.filter((x) => x.id !== "s8-summary")), true],
      ["pictorial stage", lessonScenes((s) => s.map((x) => (x.pedagogy as { representation?: string } | undefined)?.representation === "PICTORIAL"
        ? { ...x, pedagogy: { ...(x.pedagogy as object), representation: "ABSTRACT" } } : x)), true],
      ...artifacts.filter((a) => a.payload.kind === "ASSESSMENT").map((a): [string, (x: Art[]) => Art[], boolean] =>
        [`spec dropped ${a.id}`, onResource(a.id, (p) => { (p.specs as unknown[]).shift(); }), true]),
      ...["g4-frac-obj4-teacher-guide", "g4-frac-obj4-answer-key", "g4-frac-obj4-rubric"].map((id): [string, (a: Art[]) => Art[], boolean] =>
        [`sections emptied ${id}`, onResource(id, (p) => { p.sections = []; }), true]),
      ["answer key reference dropped", onResource("g4-frac-obj4-answer-key", (p) => { p.references = []; }), true],
      ["unplanned artifact", (a) => [...a, { ...clone(a[0]), id: "g4-frac-obj4-unplanned" }], true],
      ["REFER-only teacher guide deferral", onResource("g4-frac-obj4-teacher-guide", lastSection), true],
      ...METHOD_TWINS.map(([name, edit]): [string, (a: Art[]) => Art[], boolean] => [name, edit, true]),
      ["lesson requirements not supplied", (a) => a, false],
    ];
  };
  const lessonFromRules = async () => lessonRequirementsOf(loadOrderRules((await base).blueprint));
  // A summary that is admissible in every other respect, so a refusal can only come from completeness.
  const summaryWith = (packageStage: string) => ({ authority: "AI_DRAFT_ONLY", publication: "NONE", learnerVisible: false,
    deliverability: "AI_DRAFT_ONLY_UNDELIVERABLE_UNTIL_G0", failure: null, outcomes: { safety: {} },
    stages: { ...Object.fromEntries(REQUIRED_RUN_STAGES.filter((s) => s !== "SAFETY_S6_DRAFT_ONLY").map((s) => [s, "PASS"])), PACKAGE_COMPLETENESS: packageStage } });
  const proof = { authority: "AI_DRAFT_ONLY" };

  it("the lesson requirements come from the order's rules file, and match the twin harness", async () => {
    expect(await lessonFromRules()).toEqual({ ...LESSON_REQ, requiredTerms: [...AR1_REQUIRED_TERMS] });
  });

  it("per-method requirements resolve fail-closed: an undefined or repeated method id is refused, never skipped", async () => {
    const loaded = loadOrderRules((await base).blueprint)!;
    const withMethods = (methods: unknown) => ({ ...loaded, rules: { ...loaded.rules, lessonRequirements: { ...loaded.rules.lessonRequirements!, methods } } }) as typeof loaded;
    expect(() => lessonRequirementsOf(withMethods([{ methodId: "D9", minWorkedExamples: 1, minGuidedAttempts: 1 }]))).toThrow("factory_order_rules_lesson_method_undefined:D9");
    const d1 = { methodId: "D1", minWorkedExamples: 1, minGuidedAttempts: 1 };
    expect(() => lessonRequirementsOf(withMethods([d1, d1]))).toThrow("factory_order_rules_lesson_method_duplicate:D1");
  });

  it("the untouched reference package fails neither gate because of completeness; the proof records the same verdict", async () => {
    const { blueprint, artifacts } = await base;
    const v = packageVerdict(blueprint, artifacts, await lessonFromRules());
    expect(v.packageComplete).toBe(true);
    expect(liveEligibleWith(true, v)).toBe(true);
    const s = finalizeRunAdmission(summaryWith(packageCompletenessStage(v)), proof);
    expect(s.admissionFindings).toEqual([]);
    expect(s.generationEligible).toBe(true);
    const { proof: run } = await runReference();
    expect(run.packageCompleteness).toEqual({ version: v.version, packageComplete: true, resources: v.resources, lessonRequirements: "ORDER_RULES" });
  });

  it("every twin, the REFER-only case and the missing requirements: liveEligible AND final generationEligible are false", async () => {
    const { blueprint, artifacts } = await base;
    const rules = await lessonFromRules();
    const list = await twins();
    // 11 absent + 5 phases + 5 terms + 4 lesson elements + 7 specs + 3 documents + reference + unplanned + REFER-only
    // + 4 per-method twins (T2 M1 REVISE) + no rules.
    expect(list.length).toBe(43);
    for (const [name, edit, withRules] of list) {
      const v = packageVerdict(blueprint, edit(clone(artifacts)), withRules ? rules : null);
      expect(v.packageComplete, name).toBe(false);
      // Gate 1: even with plan and package check eligible, completeness alone withholds live eligibility.
      expect(liveEligibleWith(true, v), name).toBe(false);
      // Gate 2: the required stage is FAIL and is the ONLY reason the otherwise-admissible run is refused.
      const s = finalizeRunAdmission(summaryWith(packageCompletenessStage(v)), proof);
      expect(s.generationEligible, name).toBe(false);
      expect(s.admissibleForInternalAcceptance, name).toBe(false);
      expect(s.admissionFindings, name).toEqual(["stage_not_pass:PACKAGE_COMPLETENESS:FAIL"]);
    }
  });

  it("no factory at all: the stage is NOT_RUN, which admission refuses; omitting the stage is refused too", () => {
    expect(packageCompletenessStage(null)).toBe("NOT_RUN");
    expect(finalizeRunAdmission(summaryWith("NOT_RUN"), proof).admissionFindings).toEqual(["stage_not_pass:PACKAGE_COMPLETENESS:NOT_RUN"]);
    const omitted = summaryWith("PASS"); delete (omitted.stages as Record<string, string>).PACKAGE_COMPLETENESS;
    expect(finalizeRunAdmission(omitted, proof).admissionFindings).toEqual(["required_stage_missing:PACKAGE_COMPLETENESS"]);
  });
});
