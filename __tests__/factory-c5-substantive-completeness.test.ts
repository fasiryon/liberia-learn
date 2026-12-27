/**
 * C5 (T2 C5 v1.0, owner "no skeleton acceptance"): common deterministic substantive-completeness checks.
 * The PLAN_ONLY case is the REAL canary-1 architect response; the other adversarial cases follow T2's REJECT codes.
 * A populated sample must PASS (no false positives on ordinary words, a teacher demonstrating a supplied example,
 * or valid one-character numeric answers).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkSubstantiveCompleteness as check, completenessVerdict as verdict } from "@/lib/content-factory/v2/completeness";
import { generationDiagnostics } from "@/lib/content-factory/v2/generationDiagnostics";

const REAL = JSON.parse(readFileSync("__tests__/fixtures/factory/canary1-architect-responses.json", "utf8"));
const OBJECTIVE = "Find a fraction of a set of objects using equal groups.";

const populated = {
  title: "Fractions of a set: counters and pictures",
  sections: [
    { heading: "Worked example D1", text: "There are 11 pegs. 4 are painted. Count the painted pegs: 4. Count all pegs: 11. So 4/11 of the pegs are painted: 4 is the numerator (selected), 11 is the denominator (total)." },
    { heading: "Worked example D2", text: "Find 3/4 of 12 stones. Make 4 equal groups: 12 ÷ 4 = 3 stones in each group. Take 3 groups: 3 × 3 = 9. So 3/4 of 12 is 9." },
    { heading: "Teacher demonstration", text: "The teacher should demonstrate worked example D2 with 12 stones on the desk, saying each step aloud while learners copy with their own counters." },
    { heading: "Answer", text: "9" },
  ],
  textAlternative: "Twelve stones arranged in four rows of three; three rows are circled.",
  keyboardPath: "Tab moves between the four groups; Enter marks a group as taken.",
  offlineInstructions: "Use 12 small stones or bottle caps; draw four circles on paper.",
  references: ["g4-frac-obj4-lesson"],
};
const known = new Set(["g4-frac-obj4-lesson", "g4-frac-obj4-quiz"]);
const run = (payload: unknown, extra: Partial<Parameters<typeof check>[0]> = {}) =>
  check({ resourceId: "g4-frac-obj4-teacher-guide", payload, requiredNonEmpty: ["sections"], planStatements: [OBJECTIVE],
    knownIds: known, referencePaths: ["references"], ...extra });
const rules = (f: ReturnType<typeof check>) => [...new Set(f.map((x) => `${x.rule}:${x.result}`))].sort();

describe("C5 positive: a populated resource passes", () => {
  it("PASS with ordinary words, a teacher demonstrating a supplied example, and a one-character answer", () => {
    expect(run(populated)).toEqual([]);
    expect(verdict(run(populated))).toBe("PASS");
  });
});

describe("C5 REJECT codes (T2 v1.0)", () => {
  it("PLAN_ONLY: the real canary-1 architect resources (plan fields as content) are rejected", () => {
    const resources = JSON.parse(REAL.responses[0]).resources as Array<{ id: string; payload: unknown }>;
    expect(resources.length).toBe(11);
    for (const r of resources) {
      const f = check({ resourceId: r.id, payload: r.payload });
      expect(f.some((x) => x.rule === "PLAN_ONLY" && x.result === "REJECT")).toBe(true);
      expect(verdict(f)).toBe("REJECT");
    }
  });
  it("EMPTY_REQUIRED: valid-but-empty structures", () => {
    expect(rules(run({ ...populated, sections: [] }))).toContain("EMPTY_REQUIRED:REJECT");
    expect(rules(run({ ...populated, sections: [{ heading: "Worked example D1", text: "   " }] }))).toContain("EMPTY_REQUIRED:REJECT");
    expect(rules(run({ title: "x" }, { requiredNonEmpty: ["sections"] }))).toContain("EMPTY_REQUIRED:REJECT");
  });
  it("PLACEHOLDER: template tokens and stand-ins", () => {
    for (const t of ["Find {{fraction}} of {{whole}}.", "[Insert diagram here]", "TODO: add worked example", "Lorem ipsum dolor sit amet"])
      expect(rules(run({ ...populated, sections: [...populated.sections, { heading: "Practice", text: t }] }))).toContain("PLACEHOLDER:REJECT");
  });
  it("FILLER: the objective echoed as instruction, and generic prose duplicated across fields (refer)", () => {
    expect(rules(run({ ...populated, sections: [...populated.sections, { heading: "Explanation", text: OBJECTIVE }] }))).toContain("FILLER:REJECT");
    const generic = "Learners will deepen their understanding of fractions through practice.";
    const f = run({ ...populated, sections: [...populated.sections, ...[1, 2, 3].map((i) => ({ heading: `Example ${i}`, text: generic }))] });
    expect(rules(f)).toContain("FILLER:REFER");
  });
  it("REF_UNRESOLVED: a reference to a resource that does not exist in the package", () => {
    const f = run({ ...populated, references: ["g4-frac-obj4-lab-sets"] });
    expect(f).toContainEqual(expect.objectContaining({ rule: "REF_UNRESOLVED", result: "REJECT", path: "payload.references[0]" }));
  });
});

describe("T2 359925f3 #2: typed references resolve from the raw payload, not prose", () => {
  const known = new Map([["g4-frac-obj4-lesson", { kind: "LESSON", version: "1.0.0" }], ["g4-frac-obj4-answer-key", { kind: "ANSWER_KEY", version: "1.0.0" }]]);
  const doc = (extra: Record<string, unknown>) => ({ ...populated, ...extra });
  it("a sourceRef (non-prose field) to an unknown id is rejected; its resolved twin passes", () => {
    expect(check({ resourceId: "tg", payload: doc({ sourceRef: "g4-frac-obj4-missing" }), knownIds: known, referencePaths: ["sourceRef"] }))
      .toEqual([expect.objectContaining({ rule: "REF_UNRESOLVED", path: "payload.sourceRef" })]);
    expect(check({ resourceId: "tg", payload: doc({ sourceRef: "g4-frac-obj4-lesson" }), knownIds: known, referencePaths: ["sourceRef"] })).toEqual([]);
  });
  it("an absent required reference path, a wrong kind and a wrong version are rejected", () => {
    expect(check({ resourceId: "tg", payload: doc({}), knownIds: known, referencePaths: ["sourceRef"] })[0].evidence).toBe("required reference absent");
    expect(check({ resourceId: "tg", payload: doc({ scoringRef: "g4-frac-obj4-lesson" }), knownIds: known, referencePaths: [{ path: "scoringRef", kind: "ANSWER_KEY" }] })[0].evidence)
      .toBe("reference g4-frac-obj4-lesson is LESSON, ANSWER_KEY required");
    expect(check({ resourceId: "tg", payload: doc({ scoringRef: { id: "g4-frac-obj4-answer-key", version: "0.9.0" } }), knownIds: known, referencePaths: [{ path: "scoringRef", kind: "ANSWER_KEY" }] })[0].evidence)
      .toBe("reference g4-frac-obj4-answer-key@0.9.0 does not match 1.0.0");
    expect(check({ resourceId: "tg", payload: doc({ scoringRef: { id: "g4-frac-obj4-answer-key", version: "1.0.0" } }), knownIds: known, referencePaths: [{ path: "scoringRef", kind: "ANSWER_KEY" }] })).toEqual([]);
  });
});

describe("T1 F4: schema-required repeated identifiers are not filler", () => {
  it("an objective id and item ids repeated across definition, form, items and specs produce no finding", () => {
    const obj = "moe-math-g4-s1-p3-number-theory-and-fraction-obj4", item = "g4-frac-obj4-quiz-selected-item-1";
    const payload = { definition: { title: "Quiz part A", objectiveIds: [obj], alignment: { nationalObjectiveIds: [obj] } },
      form: { items: [{ itemId: item }] }, items: [{ itemId: item, objectiveIds: [obj], stimulus: { prompt: "Sample question: what fraction of the pegs are marked?" } }], specs: [{ itemId: item }] };
    expect(check({ resourceId: "quiz", payload })).toEqual([]);
  });
});

describe("C5 REFER codes (ambiguity goes to the human reviewer, never PASS)", () => {
  it("DELEGATED_AUTHORING: telling the teacher to invent required material", () => {
    const f = run({ ...populated, sections: [...populated.sections, { heading: "Practice", text: "Teachers should create five practice questions on fractions of a set." }] });
    expect(rules(f)).toContain("DELEGATED_AUTHORING:REFER");
    expect(verdict(f)).toBe("REFER");
  });
  it("DEFERRED: content promised for later generation", () => {
    const f = run({ ...populated, sections: [...populated.sections, { heading: "Diagrams", text: "Diagrams will be generated later by the factory." }] });
    expect(rules(f)).toContain("DEFERRED:REFER");
  });
  it("REJECT dominates REFER", () => {
    expect(verdict([{ rule: "DEFERRED", result: "REFER", resourceId: "r", path: "p", evidence: "" }, { rule: "PLACEHOLDER", result: "REJECT", resourceId: "r", path: "p", evidence: "" }])).toBe("REJECT");
  });
});

describe("C5 feeds the C3 four outcome states", () => {
  it("only a PASS verdict makes a resource COMPLETE; REFER and REJECT stay GENERATED with the codes", () => {
    const payloads: Record<string, unknown> = { good: populated, skel: { title: "x", sections: [] }, defer: { ...populated, sections: [{ heading: "D", text: "Diagrams will be generated later by the factory." }] } };
    const ids = Object.keys(payloads);
    const d = generationDiagnostics({ status: "AWAITING_HUMAN_REVIEW", events: [], responsesRetained: 3,
      resources: ids.map((id) => ({ id, kind: "DOCUMENT", role: "LESSON_AUTHOR", audience: "TEACHER" })),
      artifacts: ids.map((id) => ({ id, version: "1.0.0", contentHash: "c".repeat(64) })),
      completeness: (a) => { const f = check({ resourceId: a.id, payload: payloads[a.id], requiredNonEmpty: ["sections"] });
        return { complete: verdict(f) === "PASS", codes: f.map((x) => `${x.rule}:${x.result}`) }; } });
    expect(d.resources.map((r) => r.outcome)).toEqual(["COMPLETE", "GENERATED", "GENERATED"]);
    expect(d.resources[1].reason).toContain("EMPTY_REQUIRED:REJECT");
    expect(d.resources[2].reason).toContain("DEFERRED:REFER");
    expect(d.packageComplete).toBe(false);
  });
});

describe("C5 12-15 narrow false-positive fixes (reference V4 lesson): only the named cases are exempt", () => {
  const scene = (body: string, extra: Record<string, unknown> = {}) => ({ content: { body },
    accessibility: { textAlternative: `Picture for: ${body}`, keyboardPath: "Tab to each labelled control or answer field. Press Enter to check an attempt.", reducedMotion: "STATIC_EQUIVALENT" },
    offline: { mode: "FULL_OFFLINE", note: "Use tokens or paper squares with the printed text. Answers may be spoken." },
    teaching: { blocks: [{ type: "NUMERIC_RESPONSE", unit: { kind: "NONE", base: "" } }] }, ...extra });
  const lesson = (scenes: unknown[]) => ({ kind: "LESSON", candidate: { title: "Fractions of a set", scenes } });
  const rules = (payload: unknown) => check({ resourceId: "l", payload }).map((f) => `${f.rule}:${f.result}:${f.evidence}`);
  const bodies = ["Count all 9 caps first.", "Make 4 equal groups of 2 stones.", "Take 3 of the 5 groups of counters."];

  it("a unitless quantity (unit.base \"\") and the per-scene keyboard path / offline note repeated on every scene pass", () => {
    expect(rules(lesson(bodies.map((b) => scene(b))))).toEqual([]);
  });
  it("an empty prose field is still REJECT", () => {
    expect(rules(lesson([scene(""), ...bodies.map((b) => scene(b))]))).toContain("EMPTY_REQUIRED:REJECT:empty string");
  });
  it("the same explanation repeated in three scene bodies is still duplicated filler (REFER)", () => {
    const same = "Count the total first and then count the selected objects carefully.";
    expect(rules(lesson([scene(same), scene(same), scene(same)])).some((r) => r.startsWith("FILLER:REFER"))).toBe(true);
  });
  it("a placeholder or deferral inside the exempt keyboard path / offline note is still caught", () => {
    const s = scene("Count all 9 caps first.");
    expect(rules(lesson([{ ...s, accessibility: { ...s.accessibility, keyboardPath: "TODO keyboard path" } }]))).toEqual(expect.arrayContaining([expect.stringMatching(/^PLACEHOLDER:REJECT/)]));
    expect(rules(lesson([{ ...s, offline: { ...s.offline, note: "Printable pages will be provided later." } }]))).toEqual(expect.arrayContaining([expect.stringMatching(/^DEFERRED:REFER/)]));
  });
  it("prose nested under any OTHER non-prose key (purpose, audience, status, mode) is still checked (T1-INTERIM P2-1)", () => {
    const doc = (extra: Record<string, unknown>) => ({ kind: "DOCUMENT", title: "t", sections: [{ heading: "h", text: "x y z" }], ...extra });
    for (const key of ["purpose", "audience", "status", "mode", "keyPolicy"]) {
      expect(rules(doc({ [key]: { note: "" } })), key).toContain("EMPTY_REQUIRED:REJECT:empty string");
      expect(rules(doc({ [key]: { note: "Printable pages will be provided later." } })), key).toEqual(expect.arrayContaining([expect.stringMatching(/^DEFERRED:REFER/)]));
    }
  });
  it("a prose field named like a unit spelling OUTSIDE a unit object is still prose", () => {
    expect(rules({ kind: "DOCUMENT", title: "t", sections: [{ heading: "h", text: "x y z" }], base: "" })).toContain("EMPTY_REQUIRED:REJECT:empty string");
  });
});

it("refuses a unit spelling on a quantity marked as having no unit, wherever it stands", () => {
  const found = (unit: object) => check({ resourceId: "u", payload: { text: "Count the caps.", scenes: [{ scale: { unit } }] } }).filter((f) => f.path === "payload.scenes[0].scale.unit.base");
  expect(found({ kind: "NONE", base: "m" })).toMatchObject([{ rule: "ITEM_INCOMPLETE", result: "REJECT" }]);
  expect(found({ kind: "NONE", base: "" })).toEqual([]);
  expect(found({ kind: "LENGTH", base: "m" })).toEqual([]);
});
it("refuses missing measured unit spellings and blank prose nested beneath a unit", () => {
  for (const unit of [{ kind: "AREA", base: "" }, { kind: "NONE", base: "", nested: { explanation: "" } }]) {
    expect(check({ resourceId: "u", payload: { unit } }).some((f) => f.rule === "EMPTY_REQUIRED")).toBe(true);
  }
});
