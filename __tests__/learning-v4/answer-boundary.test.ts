/**
 * Owner D1 (binding, 2026-11-25): staged answer protection. A teaching block may keep a local key (FORMATIVE_LOCAL) only
 * when its activity is EXPLICITLY classified as teaching/assisted practice. Independent activities are protected. A
 * missing or ambiguous classification fails closed (protected). Activities with locally accessible answers never
 * produce official mastery evidence. Classification uses only existing authority: the V4 standard's independent phases
 * (INDEPENDENT_PHASES_1_1), its declared phases, the scene type and the candidate purpose.
 */
import { describe, expect, it } from "vitest";
import { classifyActivity, localKeyBlocks, mayCarryLocalKeys, mayProduceOfficialMastery } from "@/lib/learner-experience/teaching/answerBoundary";

const check = { type: "CHECK", id: "c1", items: [{ id: "i1", prompt: "p", options: ["a", "b"], correctIndex: 0, feedback: { correct: "y", incorrect: "n" }, optionFeedback: ["y", "n"] }] };
const scene = (over: Record<string, unknown>) => ({ id: "s", type: "PRACTICE", teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [check] }, ...over }) as never;

describe("classifyActivity (owner D1)", () => {
  it.each(["VISUALIZE", "DEMONSTRATE", "SOLVE_WITH_SUPPORT", "ANALYZE_MISTAKE", "PREDICT", "EXPERIMENT", "OBSERVE", "EXPLAIN", "EXPLORE", "INVESTIGATE", "COMPARE", "READ", "UNDERSTAND", "ANALYZE", "REVISE", "ORIENT", "RETRIEVE", "DECOMPOSE", "BUILD_WITH_SUPPORT", "DEBUG", "DEFINE", "RESEARCH_CONSTRAINTS", "DESIGN", "BUILD_OR_MODEL", "COMMUNICATE"])(
    "a declared instructional phase %s is TEACHING", (phase) => expect(classifyActivity(scene({ teaching: { phase, blocks: [check] } }))).toEqual({ kind: "TEACHING" }));
  it.each(["PRACTICE_INDEPENDENTLY", "APPLY", "REASON", "CONSTRUCT", "ASSESS", "BUILD_INDEPENDENTLY", "TEST", "REFINE"])(
    "the standard's independent phase %s is INDEPENDENT", (phase) => expect(classifyActivity(scene({ teaching: { phase, blocks: [check] } }))).toEqual({ kind: "INDEPENDENT" }));
  it("a MASTERY_CHECK is INDEPENDENT whatever its phase", () => expect(classifyActivity(scene({ type: "MASTERY_CHECK" }))).toEqual({ kind: "INDEPENDENT" }));
  it("a missing phase fails closed", () => expect(classifyActivity(scene({ teaching: { blocks: [check] } }))).toEqual({ kind: "AMBIGUOUS", reason: "phase_missing" }));
  it("an unknown phase fails closed", () => expect(classifyActivity(scene({ teaching: { phase: "WHATEVER", blocks: [check] } }))).toEqual({ kind: "AMBIGUOUS", reason: "phase_unknown" }));
  it("an independent purpose on an instructional phase is a conflict and fails closed", () =>
    expect(classifyActivity(scene({ purpose: "INDEPENDENT_PRACTICE", teaching: { phase: "OBSERVE", blocks: [check] } }))).toEqual({ kind: "AMBIGUOUS", reason: "purpose_phase_conflict" }));
  it("a guided purpose on an independent phase is a conflict and fails closed", () =>
    expect(classifyActivity(scene({ purpose: "GUIDED_PRACTICE", teaching: { phase: "PRACTICE_INDEPENDENTLY", blocks: [check] } }))).toEqual({ kind: "AMBIGUOUS", reason: "purpose_phase_conflict" }));
  it("agreeing purpose and phase classify normally", () => {
    expect(classifyActivity(scene({ purpose: "GUIDED_PRACTICE", teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [check] } }))).toEqual({ kind: "TEACHING" });
    expect(classifyActivity(scene({ purpose: "INDEPENDENT_PRACTICE", teaching: { phase: "PRACTICE_INDEPENDENTLY", blocks: [check] } }))).toEqual({ kind: "INDEPENDENT" });
  });
});

describe("local keys and official mastery", () => {
  it("lists every FORMATIVE_LOCAL block (incl. the visual), by the registry's own keyPolicy", () => {
    const s = scene({ teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [check, { type: "CALLOUT", tone: "TIP", title: "t", text: "x" }], visual: { type: "FRACTION_COMPARE", id: "f", a: { n: 1, d: 2 }, b: { n: 1, d: 3 }, prompt: "p", formativeKey: { relation: ">" } } } });
    expect(localKeyBlocks(s).map((b: any) => b.type).sort()).toEqual(["CHECK", "FRACTION_COMPARE"]);
  });
  it("local keys are allowed only in TEACHING activities", () => {
    expect(mayCarryLocalKeys(scene({}))).toBe(true);
    expect(mayCarryLocalKeys(scene({ teaching: { phase: "PRACTICE_INDEPENDENTLY", blocks: [check] } }))).toBe(false);
    expect(mayCarryLocalKeys(scene({ teaching: { blocks: [check] } }))).toBe(false);
  });
  it("an activity whose answers are locally accessible never produces official mastery evidence", () => {
    expect(mayProduceOfficialMastery(scene({}))).toBe(false);
    expect(mayProduceOfficialMastery(scene({ type: "MASTERY_CHECK", teaching: { phase: "ASSESS", blocks: [check] } }))).toBe(false);
  });
  it("a protected activity with no local keys may (subject to the separate evidence gates)", () =>
    expect(mayProduceOfficialMastery(scene({ type: "MASTERY_CHECK", teaching: { phase: "ASSESS", blocks: [] } }))).toBe(true));
  it("a teaching activity never produces official mastery even without keys", () =>
    expect(mayProduceOfficialMastery(scene({ teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [] } }))).toBe(false));
});
