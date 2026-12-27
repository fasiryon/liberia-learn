/**
 * Owner D1 item 6 (binding, 2026-11-25): practice results with locally accessible answers never enter official mastery.
 * The only lesson path toward official mastery is a MASTERY_RESPONSE disposition SUBMIT_TO_ASSESSMENT_AUTHORITY; it is
 * granted only to a protected (independent) activity with no local-key block, and fails closed without the scene.
 */
import { describe, expect, it } from "vitest";
import { hydropowerLessonExperience as lesson, hydropowerLabLink as link } from "@/lib/learner-experience/fixtures/hydropowerLesson";
import { observationDisposition } from "@/lib/learner-experience/evidenceHandoff";
import type { LessonExperience } from "@/lib/learner-experience/types";

const released: LessonExperience = { ...lesson, authority: { ...lesson.authority, status: "APPROVED_RELEASE" } };
const mastery = released.scenes.find((s) => s.type === "MASTERY_CHECK")!;
const check = { type: "CHECK", id: "c1", items: [{ id: "i1", prompt: "p", options: ["a", "b"], correctIndex: 0, feedback: { correct: "y", incorrect: "n" }, optionFeedback: ["y", "n"] }] };
const sub = (scene: unknown) => (observationDisposition as (...a: unknown[]) => string)("MASTERY_RESPONSE", released, link, null, scene);

describe("D1 item 6: no official mastery from locally answerable activities", () => {
  it("a protected mastery scene with no local keys still submits to the assessment authority", () => expect(sub(mastery)).toBe("SUBMIT_TO_ASSESSMENT_AUTHORITY"));
  it("a mastery scene carrying a local-key block is downgraded to a raw observation", () =>
    expect(sub({ ...mastery, teaching: { phase: "ASSESS", blocks: [check] } })).toBe("RAW_OBSERVATION"));
  it("a mastery hand-off placed in a TEACHING activity is downgraded", () =>
    expect(sub({ ...mastery, type: "PRACTICE", teaching: { phase: "SOLVE_WITH_SUPPORT", blocks: [] } })).toBe("RAW_OBSERVATION"));
  it("an ambiguous activity is downgraded (fail closed)", () =>
    expect(sub({ ...mastery, type: "PRACTICE", teaching: { phase: "WHATEVER", blocks: [] } })).toBe("RAW_OBSERVATION"));
  it("without the scene, a mastery response fails closed", () => expect(sub(undefined)).toBe("RAW_OBSERVATION"));
});
