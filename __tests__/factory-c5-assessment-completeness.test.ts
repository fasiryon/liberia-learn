/**
 * C5 per-resource (T2 C5 v1.0 common D checks) for assessments, and owner D4: REFER blocks COMPLETE.
 */
import { describe, expect, it } from "vitest";
import { auditAnswerPositions as audit, checkAssessmentCompleteness as check, checkPackageAnswerPositions, completenessEvidence } from "@/lib/content-factory/v2/completeness";

const opt = (id: string, text: string) => ({ optionId: id, text });
const item = (n: number, opts: { optionId: string; text: string }[]) =>
  ({ itemId: `q${n}`, version: "1.0.0", itemType: "SINGLE_SELECT", stimulus: { prompt: `Item ${n}: what fraction of the 8 pegs are painted if 3 are painted?`, options: opts } });
const spec = (n: number, correct: string, distractors: string[]) => ({ itemId: `q${n}`, itemVersion: "1.0.0", key: { kind: "SINGLE_SELECT", correctOptionId: correct },
  optionFeedback: distractors.map((d, i) => ({ optionId: d, text: i === 0
    ? "Reversal: the learner put the total on top and the selected count underneath, so 8/3 names more than the whole set."
    : "Counted the pegs that are not painted as the whole: 3 painted and 5 other pegs, so 3/5 compares painted to not painted." })), misconceptionSignals: distractors.map((d) => ({ responsePattern: d, misconceptionId: "MC-REVERSAL" })) });
const OPTS = [opt("a", "3/8"), opt("b", "8/3"), opt("c", "3/5")];
// Correct positions vary: q1 -> a (0), q2 -> c (2), q3 -> b (1).
const good = () => ({
  form: { items: [1, 2, 3].map((n) => ({ itemId: `q${n}`, itemVersion: "1.0.0" })) },
  items: [item(1, OPTS), item(2, [opt("a", "8/3"), opt("b", "3/5"), opt("c", "3/8")]), item(3, [opt("a", "8/3"), opt("b", "3/8"), opt("c", "3/5")])],
  specs: [spec(1, "a", ["b", "c"]), spec(2, "c", ["a", "b"]), spec(3, "b", ["a", "c"])],
});
const rules = (f: ReturnType<typeof check>) => [...new Set(f.map((x) => `${x.rule}:${x.result}`))].sort();

describe("C5 assessment completeness", () => {
  it("a fully populated assessment passes and is COMPLETE", () => {
    expect(check("quiz", good())).toEqual([]);
    expect(completenessEvidence(check("quiz", good())).complete).toBe(true);
  });
  it("valid-but-empty: no items", () => {
    expect(rules(check("quiz", { form: { items: [] }, items: [], specs: [] }))).toContain("EMPTY_REQUIRED:REJECT");
  });
  it("incomplete Q&A: a distractor without a protected diagnostic explanation", () => {
    const p = good(); p.specs[0].optionFeedback = p.specs[0].optionFeedback.slice(0, 1);
    expect(rules(check("quiz", p))).toEqual(["ITEM_INCOMPLETE:REJECT"]);
  });
  it("a bare verdict or a repeat of the option is not an explanation; one explanation reused for different errors is referred", () => {
    const p = good(); p.specs[0].optionFeedback[0].text = "Incorrect.";
    expect(rules(check("quiz", p))).toEqual(["ITEM_INCOMPLETE:REJECT"]);
    const q = good(); q.specs[0].optionFeedback[0].text = "8/3";
    expect(rules(check("quiz", q))).toEqual(["ITEM_INCOMPLETE:REJECT"]);
    const r = good(); r.specs[0].optionFeedback[1].text = r.specs[0].optionFeedback[0].text;
    expect(rules(check("quiz", r))).toEqual(["FILLER:REFER"]);
  });
  it("owner 12-14: a non-governed descriptive explanation without a misconception id is complete (no invented ids)", () => {
    const p = good(); for (const sp of p.specs) sp.misconceptionSignals = [];
    expect(check("quiz", p, new Set(["MC-REVERSAL"]))).toEqual([]);
  });
  it("owner 12-14: an invented (ungoverned) misconception id is rejected; a governed one is accepted", () => {
    expect(check("quiz", good(), new Set(["MC-REVERSAL"]))).toEqual([]);
    expect(rules(check("quiz", good(), new Set(["MC-OTHER"])))).toEqual(["MISCONCEPTION_UNGOVERNED:REJECT"]);
  });
  it("key not among the options", () => {
    const p = good(); p.specs[1].key.correctOptionId = "z";
    expect(rules(check("quiz", p))).toContain("KEY_INVALID:REJECT");
  });
  it("duplicate or indistinguishable options", () => {
    const p = good(); p.items[0].stimulus.options = [opt("a", "3/8"), opt("b", "3 / 8"), opt("c", "3/5")];
    expect(rules(check("quiz", p))).toContain("ITEM_INCOMPLETE:REJECT");
  });
  it("T2 #3: an orphan or duplicate scoring contract, or a duplicate item, is rejected", () => {
    const p = good(); p.specs.push(spec(9, "a", ["b", "c"]));
    expect(check("quiz", p)).toContainEqual(expect.objectContaining({ rule: "SCORING_UNMATCHED", result: "REJECT", evidence: "orphan scoring contract q9@1.0.0" }));
    const q = good(); q.specs.push(q.specs[0]);
    expect(rules(check("quiz", q))).toContain("SCORING_UNMATCHED:REJECT");
    const r = good(); r.items.push(r.items[0]);
    expect(rules(check("quiz", r))).toContain("ITEM_INCOMPLETE:REJECT");
  });
  it("an item without exactly one scoring contract, or missing from the form", () => {
    const p = good(); p.specs = p.specs.slice(0, 2);
    expect(rules(check("quiz", p))).toContain("SCORING_UNMATCHED:REJECT");
    const q = good(); q.form.items = q.form.items.slice(1);
    expect(rules(check("quiz", q))).toContain("REF_UNRESOLVED:REJECT");
  });
  it("answer position (T2 ruling): uniform or all-last from 2 items REJECTS; a singleton is an insufficient sample", () => {
    const last = [opt("a", "8/3"), opt("b", "3/5"), opt("c", "3/8")];
    const all = { form: { items: [1, 2, 3].map((n) => ({ itemId: `q${n}`, itemVersion: "1.0.0" })) }, items: [1, 2, 3].map((n) => item(n, last)), specs: [1, 2, 3].map((n) => spec(n, "c", ["a", "b"])) };
    expect(rules(check("quiz", all))).toEqual(["POSITION_PATTERN:REJECT"]);
    const two = { form: { items: all.form.items.slice(0, 2) }, items: all.items.slice(0, 2), specs: all.specs.slice(0, 2) };
    expect(rules(check("quiz", two))).toEqual(["POSITION_PATTERN:REJECT"]); // T2: uniform PAIR rejects (AR1 quiz has 2 selected items)
    const one = { form: { items: all.form.items.slice(0, 1) }, items: all.items.slice(0, 1), specs: all.specs.slice(0, 1) };
    expect(check("quiz", one)).toEqual([]);
  });
});

describe("owner 12-14: predictable answer sequences, per assessment and across the package", () => {
  const seq = (ats: number[], of = 3) => ats.map((at) => ({ at, of }));
  it("flags uniform, all-last, cycles and wrapped rotations", () => {
    expect(audit(seq([1, 1, 1])).status).toBe("PATTERN");
    expect(audit([{ at: 2, of: 3 }, { at: 3, of: 4 }, { at: 1, of: 2 }]).status).toBe("PATTERN");
    expect(audit(seq([0, 1, 0, 1, 0])).status).toBe("PATTERN");
    expect(audit(seq([0, 1, 0, 1])).status).toBe("SUSPECT");
    expect(audit(seq([0, 1, 2, 0, 1, 2, 0])).status).toBe("PATTERN");
    expect(audit(seq([0, 1, 2, 3, 0, 1], 4)).status).toBe("PATTERN");
    expect(audit(seq([3, 2, 1, 0, 3], 4)).status).toBe("SUSPECT");
  });
  it("does not flag ordinary keys: 3 distinct positions of 3 options is not a rotation", () => {
    for (const s of [[0, 2, 1], [0, 1, 2], [2, 0, 1], [1, 0, 0, 2], [2, 0, 0, 1, 2]]) expect(audit(seq(s)).status).toBe("NO_PATTERN");
  });
  it("a singleton is INSUFFICIENT_SAMPLE, reported and never evidence", () => {
    expect(audit(seq([2]))).toEqual({ status: "INSUFFICIENT_SAMPLE", detail: "1 single-select position(s)" });
    expect(audit(seq([2, 2])).status).toBe("PATTERN");                       // uniform pair
    expect(audit(seq([0, 2])).status).toBe("NO_PATTERN");                    // varied pair
    expect(audit([{ at: 2, of: 3 }, { at: 3, of: 4 }]).status).toBe("PATTERN"); // mixed option counts, all-last
  });
  it("delivery order is the FORM order, not the item array order", () => {
    // Keys: q1 -> pos 0, q2 -> pos 1, q3 -> pos 0, q4 -> pos 1. Item ARRAY order q1,q3,q2,q4 = 0,0,1,1 (no pattern);
    // FORM order q1,q2,q3,q4 = 0,1,0,1 (period-2 cycle, SUSPECT). Only reading the form finds it.
    const A = [opt("a", "3/8"), opt("b", "8/3"), opt("c", "3/5")], B = [opt("a", "8/3"), opt("b", "3/8"), opt("c", "3/5")];
    const p = { form: { items: [1, 2, 3, 4].map((n) => ({ itemId: `q${n}`, itemVersion: "1.0.0" })) },
      items: [item(1, A), item(3, A), item(2, B), item(4, B)],
      specs: [spec(1, "a", ["b", "c"]), spec(3, "a", ["b", "c"]), spec(2, "b", ["a", "c"]), spec(4, "b", ["a", "c"])] };
    expect(rules(check("quiz", p))).toEqual(["POSITION_PATTERN:REFER"]);
    expect(rules(check("quiz", { ...p, form: { items: [1, 3, 2, 4].map((n) => ({ itemId: `q${n}`, itemVersion: "1.0.0" })) } }))).toEqual([]);
  });
  it("package-wide: assessments that each look fine can form a predictable package sequence", () => {
    const one = (n: number, correct: string) => ({ form: { items: [{ itemId: `q${n}`, itemVersion: "1.0.0" }] }, items: [item(n, OPTS)], specs: [spec(n, correct, ["a", "b", "c"].filter((x) => x !== correct))] });
    const pkg = [one(1, "c"), one(2, "c"), one(3, "c")].map((payload, i) => ({ resourceId: `r${i}`, payload }));
    for (const a of pkg) expect(check(a.resourceId, a.payload)).toEqual([]);
    expect(checkPackageAnswerPositions(pkg)).toEqual([expect.objectContaining({ rule: "POSITION_PATTERN", result: "REJECT", resourceId: "PACKAGE" })]);
    const mixed = [one(1, "a"), one(2, "c"), one(3, "b")].map((payload, i) => ({ resourceId: `r${i}`, payload }));
    expect(checkPackageAnswerPositions(mixed)).toEqual([]);
  });
});

describe("T1 F1: schema-required nested objectiveIds are not plan echoes", () => {
  it("objectiveIds inside definition/items pass; plan fields at the payload top level are still PLAN_ONLY", async () => {
    const { checkSubstantiveCompleteness } = await import("@/lib/content-factory/v2/completeness");
    const nested = { definition: { title: "Quiz", objectiveIds: ["obj4"] }, items: [{ prompt: "Find 3/4 of 12.", objectiveIds: ["obj4"] }] };
    expect(checkSubstantiveCompleteness({ resourceId: "quiz", payload: nested })).toEqual([]);
    expect(checkSubstantiveCompleteness({ resourceId: "quiz", payload: { ...nested, objectiveIds: ["obj4"] } }))
      .toEqual([expect.objectContaining({ rule: "PLAN_ONLY", path: "payload.objectiveIds" })]);
  });
});

describe("owner D4: a REFERRED resource is never COMPLETE", () => {
  it("REFER alone blocks COMPLETE and is reported", () => {
    const e = completenessEvidence([{ rule: "DEFERRED", result: "REFER", resourceId: "r", path: "p", evidence: "x" }]);
    expect(e).toEqual({ complete: false, codes: ["DEFERRED:REFER"] });
  });
  it("findings expose rule codes only to the C3 summary, never option ids or text", () => {
    const p = good(); p.specs[0].optionFeedback[0].text = "";
    expect(completenessEvidence(check("quiz", p)).codes).toEqual(["ITEM_INCOMPLETE:REJECT"]);
  });
});
