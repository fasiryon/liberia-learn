import { describe, expect, it } from "vitest";
import { narrationListeners, checkNarration, learnerAudioParts, narrationPilotBlockers, spokenWords } from "@/lib/audio/narrationCheck";
import { checkPilotNarration } from "@/lib/audio/narrationPilotCheck";
import { buildLessonAudioIntegrity, sha256Text } from "@/lib/audio/lessonAudioIntegrity";
import { chunkTextForTTS } from "@/lib/audio/chunkText";
import { PRONUNCIATIONS, applyPronunciations, pronunciationVersion, type PronunciationEntry } from "@/lib/audio/pronunciationDictionary";

const approve = (entry: PronunciationEntry): PronunciationEntry => ({ ...entry, status: "APPROVED", approvedBy: "listener-1", approvedOn: "2026-12-30" });
const SAMPLE: PronunciationEntry[] = [{ term: "Gbarnga", say: "Barn-ga", heardAs: ["Barnga"], status: "PROPOSED" }, { term: "Voinjama", say: "Voyn-jah-ma", heardAs: ["Voynjama"], status: "PROPOSED" }];
const APPROVED = SAMPLE.map(approve);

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
    const proposed = PRONUNCIATIONS.map(({ term, say, heardAs }) => ({ term, say, heardAs, status: "PROPOSED" as const }));
    expect(applyPronunciations(text, proposed)).toEqual({ spoken: text, found: ["Gbarnga", "Voinjama"] });
    expect(PRONUNCIATIONS.filter(e => e.status === "PROPOSED").map(e => e.term)).toEqual(["Voinjama"]);
    expect(applyPronunciations("Voinjama").spoken).toBe("Voinjama");
  });
  it("says the owner's five words the owner's way, and still asks a listener to hear them", () => {
    const words = "Gbarnga, Gbarpolu, Grand Gedeh, Kakata and dumboy.";
    expect(applyPronunciations(words).spoken).toBe("Gbarn ga, Gbar po lu, Grand Je deh, Ca Ca Ta and Dum boy.");
    expect(applyPronunciations("Grand Bassa and Grand Kru").spoken).toBe("Grand Bassa and Grand Kru");
    expect(checkNarration(words, words).listenFor).toEqual(["Gbarnga", "Gbarpolu", "Grand Gedeh", "Kakata", "Dumboy"]);
    expect(checkNarration("Go to Gbarnga.", "Go to Barnga.").verdict).toBe("HOLD");
  });
  it("applies approved entries to whole words only", () => {
    expect(applyPronunciations(text, APPROVED).spoken).toBe("Barn-ga is in Bong. We drove from Voyn-jah-ma to Barn-ga. Gbarngaville is not listed.");
    expect(checkNarration("Go to Gbarnga.", "Go to Barnga.", APPROVED)).toMatchObject({ verdict: "PASS", listenFor: ["Gbarnga"] });
    expect(checkNarration("Go to Gbarnga.", "Go to Banga.", APPROVED).verdict).toBe("HOLD");
  });
  it("has a version that changes with any entry", () => { expect(pronunciationVersion()).toMatch(/^pron-[a-f0-9]{12}$/); expect(pronunciationVersion(APPROVED)).not.toBe(pronunciationVersion()); });
});

describe("mathematical signs (Atlas, 2026-12-23)", () => {
  it.each([["-5", "five"], ["−4", "four"], ["5-2", "five two"], ["(-3)", "three"], ["5 -2", "five two"], ["-x", "x"], ["x-5", "x five"], ["7−x", "seven x"], ["The answer is -5.", "The answer is five."], [".5", "five"], ["3.5", "three point six"]])("%s read as '%s' is held", (a, b) => expect(checkNarration(a, b).verdict).toBe("HOLD"));
  it.each([["-5", "minus five"], ["−4", "Minus 4."], ["5-2", "five minus two"], ["5-2", "5 - 2"], ["x-5", "x minus five"], [".5", "zero point five"], ["a 5-year plan", "a five year plan"], ["covid-19", "covid nineteen"], ["an x-ray", "an x ray"], ["It's a well-known e-mail", "it's a well known e mail"], ["and/or", "and or"]])("%s read as '%s' passes", (a, b) => expect(checkNarration(a, b)).toMatchObject({ verdict: "PASS" }));
  it.each([["5²", "fifty-two"], ["2^3", "two three"], ["√9", "nine"], ["3:4", "three four"], ["5!", "five"], ["2(3+4)", "two three plus four"], ["x/2", "x two"], ["a/b", "a b"], ["H₂O", "H two O"], ["±3", "three"], ["2*3", "two three"], ["€5", "five"], ["1.2.3", "one point two three"], ["⅔", "two three"], ["5--2", "five minus minus two"], ["5 minus 2", "5-2"]])("%s is ambiguous, so '%s' is held", (a, b) => expect(checkNarration(a, b).verdict).toBe("HOLD"));
});

describe("pilot readiness", () => {
  const today = "2026-12-30", sourceText = "Hello, Musu.", contentVersion = "v1", lesson = { sourceText, contentVersion }, sha = "a".repeat(64), trust = { listeners: ["owner-account"], entries: PRONUNCIATIONS, today };
  const good = (said = sourceText, heard: string | null = said, partNumber = 1, whole = said) => ({ partNumber, status: "GENERATED", storageUrl: "https://fixture.invalid/a.mp3", charLength: said.length, ...buildLessonAudioIntegrity({ sourceText: whole }), assetSha256: sha, check: { ...checkNarration(said, heard), assetSha256: sha } });
  const blockers = (parts: unknown, of = lesson, t = trust) => narrationPilotBlockers({ status: "GENERATED", contentVersion, audioParts: parts }, of, t);
  const review = (said: string, extra: object = {}) => ({ decision: "APPROVED", reviewer: "owner-account", reviewedOn: today, assetSha256: sha, sourceSha256: sha256Text(said), pronunciationVersion: checkNarration(said, said).pronunciationVersion, ...extra });
  it("passes a checked clip of exactly this lesson, and nothing without audio", () => {
    expect(blockers([good()])).toEqual([]);
    for (const none of [null, undefined, { status: "GENERATED", contentVersion }, { status: "HELD", contentVersion, audioParts: [good()] }, { status: "PENDING", contentVersion, audioParts: [good()] }]) expect(narrationPilotBlockers(none, lesson, trust)).toEqual(["narration_missing"]);
    expect(blockers([good()], { ...lesson, sourceText: "  " })).toEqual(["narration_no_text"]);
  });
  it("Atlas's case: one part numbered 2, an empty hash and a bare PASS", () => {
    const bare = { status: "GENERATED", assetSha256: "", check: { verdict: "PASS", listenFor: [] } };
    expect(blockers([{ ...bare, partNumber: 2 }])).toEqual(["narration_parts_do_not_match"]); expect(blockers([{ ...bare, partNumber: 1 }])).toEqual(["narration_missing:part_1"]);
    expect(blockers([{ ...good(), check: bare.check }])).toEqual(["narration_unchecked:part_1"]);
  });
  it("needs every part once and in order", () => {
    const long = Array.from({ length: 400 }, (_, i) => `Sentence ${i} is here.`).join(" "), chunks = chunkTextForTTS(long), parts = chunks.map((c, i) => good(c, c, i + 1, long)), of = { ...lesson, sourceText: long };
    expect(chunks.length).toBeGreaterThan(1); expect(blockers(parts, of)).toEqual([]);
    for (const wrong of [parts.slice(1), parts.slice(0, -1), [...parts].reverse(), [...parts, parts[0]], [null, ...parts.slice(1)]]) expect(blockers(wrong, of)).toEqual(["narration_parts_do_not_match"]);
    expect(blockers([{ ...parts[0], status: "FAILED" }, ...parts.slice(1)], of)).toEqual(["narration_missing:part_1"]);
    expect(blockers([{ ...parts[1], partNumber: 1 }, ...parts.slice(1)], of)).toEqual(["narration_check_not_for_this_clip:part_1"]);
  });
  it.each<[string, object]>([
    ["narration_missing", { assetSha256: "A".repeat(64) }], ["narration_missing", { storageUrl: "" }], ["narration_other_text", { sourceTextHash: "0".repeat(64) }], ["narration_unchecked", { check: undefined }],
    ["narration_check_not_for_this_clip", { check: { ...good().check, assetSha256: "b".repeat(64) } }], ["narration_check_not_for_this_clip", { check: { ...good().check, version: "narration-check/1.0.0" } }],
    ["narration_check_not_for_this_clip", { check: { ...good().check, sourceSha256: "0".repeat(64) } }], ["narration_check_not_for_this_clip", { check: { ...good().check, pronunciationVersion: "pron-0" } }],
    ["narration_held", { check: { ...good().check, transcript: "Goodbye." } }], ["narration_held", { check: { ...good().check, verdict: "HOLD" } }], ["narration_unchecked", { check: { ...good().check, transcript: null } }],
  ])("%s", (reason, change) => expect(blockers([{ ...good(), ...change }])).toEqual([`${reason}:part_1`]));
  it("another version of the lesson does not count", () => expect(blockers([good()], { ...lesson, contentVersion: "v2" })).toEqual(["narration_other_version"]));
  it("a listener's decision counts only from a qualified person, for this file, text and dictionary", () => {
    const said = "Go to Gbarnga.", of = { ...lesson, sourceText: said }, held = good(said, "Go to Barnga."), names = "narration_names_not_heard:part_1";
    expect(blockers([good(said)], of)).toEqual([names]); expect(blockers([held], of)).toEqual(["narration_held:part_1"]);
    expect(blockers([{ ...held, review: review(said) }], of)).toEqual([]); expect(blockers([{ ...held, review: review(said, { decision: "REJECTED" }) }], of)).toEqual(["narration_rejected:part_1"]);
    for (const wrong of [{ reviewer: "someone" }, { reviewer: "" }, { assetSha256: "b".repeat(64) }, { sourceSha256: "0".repeat(64) }, { pronunciationVersion: "pron-0" }, { reviewedOn: "2026-12-31" }, { reviewedOn: "soon" }, { decision: "YES" }])
      expect(blockers([{ ...good(said), review: review(said, wrong) }], of), JSON.stringify(wrong)).toEqual([names]);
    expect(blockers([{ ...good(said), review: review(said) }], of, { ...trust, entries: APPROVED })).toEqual(["narration_check_not_for_this_clip:part_1"]);
  });
  it("nobody is a qualified listener until the private setting names them", () => { expect(narrationListeners(undefined)).toEqual([]); });
  it("a new dictionary entry leaves clips without that name alone", () => expect(blockers([good()], lesson, { ...trust, entries: APPROVED })).toEqual([]));
  it("learners receive neither transcripts nor listeners' names", () => {
    expect(learnerAudioParts([{ ...good(), review: review(sourceText) }])).toEqual([expect.not.objectContaining({ check: expect.anything(), review: expect.anything() })]);
    expect(Object.keys((learnerAudioParts([{ ...good(), review: review(sourceText) }]) as object[])[0])).not.toEqual(expect.arrayContaining(["check"])); expect(JSON.stringify(learnerAudioParts([{ ...good(), review: review(sourceText) }]))).not.toMatch(/owner-account|transcript/); expect(learnerAudioParts(null)).toBeNull();
  });
  it("reports every named lesson; an unknown lesson or an empty list blocks", async () => {
    const db = { curriculumContent: { findMany: async () => [{ contentId: "a", version: contentVersion, payload: { body: sourceText }, audioAssets: [] }] } } as never;
    expect(await checkPilotNarration(db, ["a", "b"])).toEqual({ satisfied: false, blockers: { a: ["narration_missing"], b: ["lesson_not_found"] } }); expect((await checkPilotNarration(db, [])).satisfied).toBe(false);
  });
});
