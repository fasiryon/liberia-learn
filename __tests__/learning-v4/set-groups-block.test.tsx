/**
 * Owner 2026-11-20 decision 5: ONE minimal V4 equal-groups manipulative (SET_GROUPS, teaching-blocks/1.4.0, additive).
 * The cell records the need: SET_FRACTION_MANIPULATIVE_REQUIRED (lib/learning-authority/cells/grade4Math.ts:103).
 * Learners deal counters into groups, see whether the share is equal, take groups, write the fraction and the count,
 * and explain why. TEACH mode gives meaningful feedback (including the numerator/denominator reversal); INDEPENDENT
 * mode gives none and its completion never depends on correctness (Continue must not reveal the answer).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { KNOWN_REGISTRY_VERSIONS, validatePackageBlocks } from "@/lib/learner-experience/teaching/registries";
import { TEACHING_BLOCK_REGISTRY_VERSION_1_4, validateBlock_1_4, setGroupsTextAlternative } from "@/lib/learner-experience/teaching/registry-1.4";
import { evaluateSetGroups, initialSetGroups, setGroupsReducer, type SetGroupsState } from "@/lib/learner-experience/teaching/setGroups";
import { TeachingBlockView } from "@/components/experience/teaching/TeachingBlocks";

const CTX = { subject: "MATH", grade: 4 };
const teach = { type: "SET_GROUPS", id: "find-three-quarters", mode: "TEACH", item: { one: "bottle cap", many: "bottle caps" }, total: 12, groups: 4, take: 3,
  prompt: "Share 12 bottle caps into 4 equal groups. Find 3/4 of the caps.", explainPrompt: "Explain why your answer is right.", caption: "Twelve caps in four equal groups.",
  formativeKey: { count: 9 } };
const independent = { ...teach, id: "find-independent", mode: "INDEPENDENT", formativeKey: undefined };
const play = (block: typeof teach, steps: Parameters<typeof setGroupsReducer>[1][]) => steps.reduce((s, a) => setGroupsReducer(s, a, block as never), initialSetGroups(block as never));
const fullShare = (b: typeof teach): Parameters<typeof setGroupsReducer>[1][] => Array.from({ length: b.total / b.groups }, () => ({ kind: "DEAL_ROUND" as const }));

describe("registry teaching-blocks/1.4.0 (additive)", () => {
  it("is a known version; 1.1.0-1.3.0 stay known and unchanged in the dispatcher", () => {
    expect(TEACHING_BLOCK_REGISTRY_VERSION_1_4).toBe("teaching-blocks/1.4.0");
    expect(KNOWN_REGISTRY_VERSIONS).toEqual(["teaching-blocks/1.1.0", "teaching-blocks/1.2.0", "teaching-blocks/1.3.0", "teaching-blocks/1.4.0"]);
  });
  it("accepts a valid TEACH and INDEPENDENT block for Grade 4 Mathematics", () => {
    expect(validateBlock_1_4(teach, CTX).problems).toEqual([]);
    expect(validateBlock_1_4(independent, CTX).problems).toEqual([]);
    expect(validatePackageBlocks("teaching-blocks/1.4.0", [teach, independent], CTX)).toEqual([]);
  });
  it("refuses an unequal share, a take beyond the groups, a wrong teaching key, a key in independent mode, and another subject", () => {
    expect(validateBlock_1_4({ ...teach, total: 13 }, CTX).problems).toContain("set_groups_not_divisible");
    expect(validateBlock_1_4({ ...teach, take: 5 }, CTX).problems).toContain("set_groups_take_exceeds_groups");
    expect(validateBlock_1_4({ ...teach, formativeKey: { count: 3 } }, CTX).problems).toContain("set_groups_key_wrong");
    expect(validateBlock_1_4({ ...teach, formativeKey: undefined }, CTX).problems).toContain("set_groups_teach_key_missing");
    expect(validateBlock_1_4({ ...independent, formativeKey: { count: 9 } }, CTX).problems).toContain("set_groups_independent_key_forbidden");
    expect(validateBlock_1_4(teach, { subject: "SCIENCE", grade: 4 }).problems.join(" ")).toMatch(/subject|fit/);
  });
  it("other block types validate exactly as under 1.3.0", () => {
    const fraction = { type: "FRACTION_MODEL", id: "f", representation: "BAR", parts: 4, shaded: 3, interaction: "NONE", caption: "Three quarters." };
    expect(validatePackageBlocks("teaching-blocks/1.4.0", [fraction], CTX)).toEqual(validatePackageBlocks("teaching-blocks/1.3.0", [fraction], CTX));
  });
  it("has a complete paper / no-device equivalent", () => {
    const text = setGroupsTextAlternative(teach as never);
    expect(text).toMatch(/12 bottle caps/);
    expect(text).toMatch(/4 (equal )?groups|4 rings/);
    expect(text).toMatch(/explain/i);
    expect(text).not.toMatch(/\b9\b/);
  });
});

describe("TEACH mode: manipulate, share equally, take, write the fraction, explain; meaningful feedback", () => {
  it("dealing: counters move from the pile into groups; a full share is equal", () => {
    let s: SetGroupsState = play(teach, [{ kind: "DEAL_ONE", group: 0 }, { kind: "DEAL_ONE", group: 0 }]);
    expect(s.pile).toBe(10); expect(s.counts).toEqual([2, 0, 0, 0]);
    expect(evaluateSetGroups(s, teach as never).share).toBe("INCOMPLETE");
    const lopsided = play(teach, Array.from({ length: 12 }, () => ({ kind: "DEAL_ONE" as const, group: 0 })));
    expect(lopsided.counts).toEqual([12, 0, 0, 0]);
    expect(evaluateSetGroups(lopsided, teach as never).share).toBe("UNEQUAL");
    expect(evaluateSetGroups(setGroupsReducer(lopsided, { kind: "CHECK" }, teach as never), teach as never).feedback.map((f) => f.kind)).toContain("UNEQUAL_GROUPS");
    s = setGroupsReducer(s, { kind: "RETURN_ONE", group: 0 }, teach as never);
    expect(s.counts[0]).toBe(1);
    s = play(teach, fullShare(teach));
    expect(s.counts).toEqual([3, 3, 3, 3]);
    expect(evaluateSetGroups(s, teach as never).share).toBe("EQUAL");
  });
  it("feedback names the problem: counters left, unequal groups, wrong number of groups taken, the reversal, a short explanation", () => {
    const kinds = (s: SetGroupsState) => evaluateSetGroups(s, teach as never).feedback.map((f) => f.kind);
    expect(kinds(play(teach, [{ kind: "DEAL_ONE", group: 0 }, { kind: "CHECK" }]))).toContain("COUNTERS_LEFT");
    const shared = [...fullShare(teach)];
    expect(kinds(play(teach, [...shared, { kind: "TOGGLE_TAKE", group: 0 }, { kind: "CHECK" }]))).toContain("TAKE_COUNT_WRONG");
    const taken = [...shared, { kind: "TOGGLE_TAKE" as const, group: 0 }, { kind: "TOGGLE_TAKE" as const, group: 1 }, { kind: "TOGGLE_TAKE" as const, group: 2 }];
    expect(kinds(play(teach, [...taken, { kind: "SET_FRACTION", numerator: "4", denominator: "3" }, { kind: "SET_COUNT", value: "9" }, { kind: "SET_EXPLANATION", text: "ok" }, { kind: "CHECK" }])))
      .toEqual(expect.arrayContaining(["FRACTION_REVERSED", "EXPLANATION_TOO_SHORT"]));
    const right = play(teach, [...taken, { kind: "SET_FRACTION", numerator: "3", denominator: "4" }, { kind: "SET_COUNT", value: "9" },
      { kind: "SET_EXPLANATION", text: "I shared 12 caps into 4 equal groups of 3 and took 3 groups, so 9 caps." }, { kind: "CHECK" }]);
    expect(evaluateSetGroups(right, teach as never)).toMatchObject({ done: true, feedback: [{ kind: "CORRECT" }] });
  });
});

describe("INDEPENDENT mode: no assistance, and completion never reveals correctness", () => {
  const answer = (count: string, num: string, den: string) => play(independent as never, [...fullShare(teach), { kind: "TOGGLE_TAKE", group: 0 }, { kind: "SET_FRACTION", numerator: num, denominator: den },
    { kind: "SET_COUNT", value: count }, { kind: "SET_EXPLANATION", text: "Because I shared the caps into equal groups first." }, { kind: "CHECK" }]);
  it("a wrong and a right response are both 'done' with no feedback at all", () => {
    const wrong = evaluateSetGroups(answer("4", "4", "1"), independent as never), right = evaluateSetGroups(answer("9", "3", "4"), independent as never);
    expect(wrong).toEqual(right);
    expect(wrong).toMatchObject({ done: true, feedback: [] });
  });
  it("the independent markup carries no key, no teaching feedback and no automatic total", () => {
    const html = renderToStaticMarkup(<TeachingBlockView block={independent as never} onDone={() => undefined} />);
    // Nothing is saved or sent, so the page must not promise that a teacher receives it.
    expect(html).toContain("This page does not save this work. Show it to your teacher.");
    expect(html).toContain("data-set-groups=\"find-independent\"");
    expect(html).not.toMatch(/formativeKey|Check my|correct|caps taken altogether/i);
  });
  it("the teaching markup offers the check and is keyboard operable (native buttons and labelled inputs)", () => {
    const html = renderToStaticMarkup(<TeachingBlockView block={teach as never} onDone={() => undefined} />);
    expect(html).toMatch(/<button[^>]*>[^<]*Share one to each group/);
    expect(html).toMatch(/Check my/);
    expect((html.match(/<label/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});
