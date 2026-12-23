import { describe, expect, it } from "vitest";
import { checkNarration, narrationPilotBlockers, spokenWords } from "@/lib/audio/narrationCheck";
import { PRONUNCIATIONS, applyPronunciations, pronunciationVersion, type PronunciationEntry } from "@/lib/audio/pronunciationDictionary";

const approve = (entry: PronunciationEntry): PronunciationEntry => ({ ...entry, status: "APPROVED", approvedBy: "listener-1", approvedOn: "2026-12-30" });
const APPROVED = PRONUNCIATIONS.map(approve);

describe("the words a reader would say", () => {
  it.each([
    ["3/4 of 12", "three quarters of twelve"], ["three-fourths of 12", "Three quarters of twelve."], ["¾ of 12", "three quarters of 12"], ["1/2", "one half"], ["2/3 and 8/12", "two thirds and eight twelfths"],
    ["1,250", "one thousand two hundred and fifty"], ["105", "one hundred and five"], ["3.05", "three point zero five"], ["2x + 5 = 17", "two x plus five equals seventeen"], ["7 × 8", "seven times eight"],
    ["the 21st day", "the twenty-first day"], ["the 4th step", "the fourth step"], ["50%", "fifty percent"], ["US$5", "five US dollars"], ["L$200", "two hundred Liberian dollars"], ["10 − 4", "ten minus four"], ["It’s 5.", "it's five"], ["your neighbour", "your neighbor"], ["007", "zero zero seven"],
  ])("%s = %s", (a, b) => expect(spokenWords(a)).toEqual(spokenWords(b)));
  it.each([["L$200", "two hundred dollars"], ["1/4", "one half"], ["15", "fifty"], ["3.5", "three five"], ["it's", "its"], ["10 − 4", "ten four"], ["salt and pepper", "salt pepper"]])("%s is not %s", (a, b) => expect(spokenWords(a)).not.toEqual(spokenWords(b)));
});

describe("transcript check", () => {
  const lesson = "Musu has 12 plantains. She gives away 1/4 of them. How many are left?";
  it("passes only a word-for-word reading", () => expect(checkNarration(lesson, "Musu has twelve plantains. She gives away one quarter of them. How many are left?")).toMatchObject({ verdict: "PASS", reason: "match", differences: [] }));
  it.each([
    ["an added opening", "Sure, here is the lesson. " + lesson, { kind: "added", expected: "", heard: "sure here is the lesson", number: false }],
    ["an added ending", lesson + " Nine.", { kind: "added", expected: "", heard: "nine", number: true }],
    ["a missing sentence", "Musu has 12 plantains. How many are left?", { kind: "missing", expected: "she gives away one quarter of them", number: true }],
    ["a changed number", lesson.replace("12", "20"), { kind: "changed", expected: "twelve", heard: "twenty", number: true }],
    ["a changed fraction", lesson.replace("1/4", "3/4"), { kind: "changed", expected: "one quarter", heard: "three quarters", number: true }],
    ["one missing small word", lesson.replace("gives away", "gives"), { kind: "missing", expected: "away", number: false }],
    ["a repeated word", lesson.replace("How many", "How how many"), { kind: "added", heard: "how", number: false }],
  ])("holds %s", (_name, heard, difference) => {
    const check = checkNarration(lesson, heard); expect(check.verdict).toBe("HOLD"); expect(check.differences).toEqual([expect.objectContaining(difference)]);
  });
  it("holds a swap of two words", () => expect(checkNarration("five minus three", "three minus five").verdict).toBe("HOLD"));
  it.each([null, "", "  "])("holds when there is no transcript (%j)", heard => expect(checkNarration(lesson, heard)).toMatchObject({ verdict: "HOLD", reason: "transcript_unavailable" }));
});

describe("pronunciation dictionary", () => {
  const text = "Gbarnga is in Bong. We drove from Voinjama to gbarnga. Gbarngaville is not listed.";
  it("changes nothing until a Liberian listener has approved an entry", () => {
    expect(PRONUNCIATIONS.every(e => e.status === "PROPOSED")).toBe(true);
    expect(applyPronunciations(text)).toEqual({ spoken: text, found: ["Gbarnga", "Voinjama"] });
    expect(checkNarration("Go to Gbarnga.", "Go to Barnga.").verdict).toBe("HOLD");
  });
  it("applies approved entries to whole words only", () => {
    expect(applyPronunciations(text, APPROVED).spoken).toBe("Barn-ga is in Bong. We drove from Voyn-jah-ma to Barn-ga. Gbarngaville is not listed.");
    expect(checkNarration("Go to Gbarnga.", "Go to Barnga.", APPROVED)).toMatchObject({ verdict: "PASS", listenFor: ["Gbarnga"] });
    expect(checkNarration("Go to Gbarnga.", "Go to Banga.", APPROVED).verdict).toBe("HOLD");
  });
  it("has a version that changes with any entry", () => { expect(pronunciationVersion()).toMatch(/^pron-[a-f0-9]{12}$/); expect(pronunciationVersion(APPROVED)).not.toBe(pronunciationVersion()); });
});

describe("pilot readiness", () => {
  const sha = "a".repeat(64), pass = checkNarration("Hello.", "Hello."), part = (extra: object = {}) => ({ partNumber: 1, status: "GENERATED", assetSha256: sha, check: pass, ...extra });
  const review = { decision: "APPROVED" as const, reviewer: "listener-1", reviewedOn: "2026-12-30", assetSha256: sha };
  const blockers = (...audioParts: object[]) => narrationPilotBlockers({ status: "GENERATED", audioParts });
  it("needs checked audio for every part", () => {
    expect(blockers(part())).toEqual([]);
    for (const missing of [null, undefined, { status: "GENERATED" }, { status: "GENERATED", audioParts: [] }, { status: "HELD", audioParts: [part()] }, { status: "PENDING", audioParts: [part()] }]) expect(narrationPilotBlockers(missing)).toEqual(["narration_missing"]);
    expect(blockers(part(), part({ partNumber: 2, status: "FAILED" }))).toEqual(["narration_missing:part_2"]);
    expect(blockers(part({ check: undefined }))).toEqual(["narration_unchecked:part_1"]);
    expect(blockers(part({ check: checkNarration("Hello.", "Goodbye.") }))).toEqual(["narration_held:part_1"]);
    expect(blockers(part({ check: checkNarration("Gbarnga", "Gbarnga") }))).toEqual(["narration_names_not_heard:part_1"]);
  });
  it("a listener's decision counts only for the exact file they heard", () => {
    expect(blockers(part({ check: undefined, review }))).toEqual([]);
    expect(blockers(part({ check: undefined, review: { ...review, assetSha256: "b".repeat(64) } }))).toEqual(["narration_unchecked:part_1"]);
    expect(blockers(part({ review: { ...review, decision: "REJECTED" } }))).toEqual(["narration_rejected:part_1"]);
  });
});
