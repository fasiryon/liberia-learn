import { PREVIOUS_VOICE, narrationSections } from "@/lib/audio/narrationVoice";
import { readLessonAudioIntegrity, sha256Text } from "@/lib/audio/lessonAudioIntegrity";
import { PRONUNCIATIONS, applyPronunciations, pronunciationVersion, type PronunciationEntry } from "@/lib/audio/pronunciationDictionary";

/**
 * Compares what a clip says with what the lesson says. Any added, missing or changed word or number holds the clip for a
 * person. When unsure it holds: a false hold costs a listener a minute, a false pass teaches a child something wrong.
 */
export const NARRATION_CHECK_VERSION = "narration-check/2.0.0";
export type NarrationDifference = { kind: "added" | "missing" | "changed"; expected: string; heard: string; number: boolean };
export type NarrationCheck = {
  version: string;
  /** Of the entries for names in this clip only, so a new entry elsewhere does not undo a finished check. */
  pronunciationVersion: string;
  /** What was heard, and the hash of what should be said: the verdict can be worked out again from these. */
  transcript: string | null; sourceSha256: string; verdict: "PASS" | "HOLD"; reason: "match" | "differences" | "ambiguous_notation" | "transcript_unavailable";
  differences: NarrationDifference[];
  /** Listed names in this clip. Only a person can judge how they sound. */
  listenFor: string[];
};

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const ORDINALS: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
const SCALES = ["hundred", "thousand", "million", "billion"];
const FRACTION_NAMES: Record<number, string> = { 2: "half", 4: "quarter" };
function cardinal(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
  const [size, name] = n < 1000 ? [100, "hundred"] : n < 1e6 ? [1000, "thousand"] : n < 1e9 ? [1e6, "million"] : [1e9, "billion"];
  return `${cardinal(Math.floor(n / size))} ${name}${n % size ? ` ${cardinal(n % size)}` : ""}`;
}
function ordinal(n: number): string {
  const words = cardinal(n).split(" "), last = words.pop()!;
  return [...words, ORDINALS[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`)].join(" ");
}
/** Too long to read as one number: digit by digit, as with a phone number. */
const spell = (digits: string) => (digits.length > 12 || (digits.length > 1 && digits.startsWith("0")) ? [...digits].map(d => ONES[+d]).join(" ") : cardinal(+digits));
function fraction(top: number, bottom: number): string {
  if (bottom < 2 || bottom > 100) return `${cardinal(top)} over ${cardinal(bottom)}`;
  const name = FRACTION_NAMES[bottom] ?? ordinal(bottom);
  return `${cardinal(top)} ${top === 1 ? name : name === "half" ? "halves" : `${name}s`}`;
}
const SPELLINGS: Record<string, string> = { neighbor: "neighbour", neighbors: "neighbours", color: "colour", colors: "colours", favorite: "favourite", center: "centre", meter: "metre", meters: "metres",
  liter: "litre", liters: "litres", fourth: "quarter", fourths: "quarters", okay: "ok" };
const SYMBOLS: readonly [RegExp, string][] = [[/%/g, " percent "], [/=/g, " equals "], [/\+/g, " plus "], [/[×✕]/g, " times "], [/÷/g, " divided by "], [/°/g, " degrees "], [/&/g, " and "],
  [/</g, " is less than "], [/>/g, " is greater than "], [/−/g, " minus "],
  // A dash is a minus before a number or a single letter, unless it joins a word ("covid-19", "5-year", "x-ray").
  [/(?<!\p{L}{2})(?<!\p{L}['’]\p{L})\s?[-–]\s?(?=\d|\p{L}(?![\p{L}'-]))/gu, " minus "]];
/** Notation that can be read in more than one way, or that would vanish from the comparison. A person decides. */
const AMBIGUOUS = [/[⁰¹²³⁴-⁹₀-₉⁺⁻₊₋⅐-⅞↉]/u, /[^\S\n]*[^\P{S}$+=<>÷×°−✕]/u, /[_*]\s*\d|\d\s*[_*]/, /\d\s*:\s*\d/, /\d!/, /[\d)]\(/, /\d\.\d+\.\d/, /[′″\\]/, /\d\s*[-–−]\s*[-–−]/];
/** After fractions are read, a slash beside a number or a single letter has no agreed reading. */
const SLASH = /\d\s*\/|\/\s*\d|(?<!\p{L})\p{L}\s*\/\s*\p{L}(?!\p{L})/u;
/** "5-2" in a transcript may be "five minus two" or "five to two". */
const HEARD_RANGE = /\d[-–]\d/;
const FRACTION = /(?<![\d./])(\d{1,3})\/(\d{1,3})(?![\d/])/g;
const isAmbiguous = (text: string) => AMBIGUOUS.some(pattern => pattern.test(text)) || SLASH.test(text.replace(FRACTION, " "));

/** The words a reader would say, in one spelling: numbers become words, symbols become names, punctuation goes. */
export function spokenWords(text: string): string[] {
  let s = text.replace(/½/g, " 1/2 ").replace(/¼/g, " 1/4 ").replace(/¾/g, " 3/4 ").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’‘]/g, "'");
  s = s.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/(us|l)?\$\s?(\d+(?:\.\d+)?)/g, (_, country, amount) => `${amount} ${country === "l" ? "liberian " : country === "us" ? "us " : ""}dollars`);
  s = s.replace(FRACTION, (_, a, b) => ` ${fraction(+a, +b)} `);
  s = s.replace(/(?<![\d.])\.(?=\d)/g, "0.");
  for (const [symbol, name] of SYMBOLS) s = s.replace(symbol, name);
  s = s.replace(/(\d+)(?:st|nd|rd|th)\b/g, (_, n) => ` ${n.length > 12 ? spell(n) : ordinal(+n)} `)
    .replace(/(\d+)\.(\d+)/g, (_, whole, part) => ` ${spell(whole)} point ${[...part].map(d => ONES[+d]).join(" ")} `).replace(/\d+/g, n => ` ${spell(n)} `);
  const words = s.replace(/[^\p{L}' ]+/gu, " ").split(/\s+/).map(w => w.replace(/^'+|'+$/g, "")).filter(Boolean).map(w => SPELLINGS[w] ?? w);
  // "one hundred and five" and "one hundred five" are the same number.
  return words.filter((w, i) => !(w === "and" && SCALES.includes(words[i - 1]) && isNumberWord(words[i + 1])));
}
const NUMBER_WORDS = new Set([...ONES, ...TENS, ...SCALES, "point", "minus", "half", "halves", "quarter", "quarters", ...Array.from({ length: 100 }, (_, i) => ordinal(i + 1).split(" ").at(-1)!).flatMap(w => [w, `${w}s`])]);
const isNumberWord = (word: string | undefined) => word !== undefined && NUMBER_WORDS.has(word);

/** Word-by-word alignment by longest common subsequence. Neighbouring removals and additions become one change. */
function align(expected: string[], heard: string[]): NarrationDifference[] {
  const width = heard.length + 1, best = new Uint32Array((expected.length + 1) * width);
  for (let i = expected.length - 1; i >= 0; i--) for (let j = heard.length - 1; j >= 0; j--)
    best[i * width + j] = expected[i] === heard[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
  const differences: NarrationDifference[] = [];
  let i = 0, j = 0, lost: string[] = [], extra: string[] = [];
  const flush = () => {
    if (lost.length || extra.length) differences.push({ kind: !lost.length ? "added" : !extra.length ? "missing" : "changed", expected: lost.join(" "), heard: extra.join(" "), number: [...lost, ...extra].some(isNumberWord) });
    lost = []; extra = [];
  };
  while (i < expected.length || j < heard.length) {
    if (i < expected.length && j < heard.length && expected[i] === heard[j]) { flush(); i++; j++; }
    else if (j >= heard.length || (i < expected.length && best[(i + 1) * width + j] >= best[i * width + j + 1])) lost.push(expected[i++]);
    else extra.push(heard[j++]);
  }
  flush();
  return differences;
}

/** Listed names are written one way on both sides. Only approved spellings count as the right sound. */
function unifyNames(text: string, entries: readonly PronunciationEntry[]): string {
  for (const entry of entries) if (entry.status === "APPROVED") for (const spelling of [entry.say, ...entry.heardAs])
    text = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), entry.term);
  return text;
}

/** `transcript` null: the clip could not be transcribed, so it is held. */
export function checkNarration(source: string, transcript: string | null, entries: readonly PronunciationEntry[] = PRONUNCIATIONS): NarrationCheck {
  const listenFor = applyPronunciations(source, entries).found;
  const base = { version: NARRATION_CHECK_VERSION, pronunciationVersion: pronunciationVersion(entries.filter(entry => listenFor.includes(entry.term))), listenFor, transcript, sourceSha256: sha256Text(source) };
  if (!transcript?.trim()) return { ...base, verdict: "HOLD", reason: "transcript_unavailable", differences: [] };
  const differences = align(spokenWords(unifyNames(source, entries)), spokenWords(unifyNames(transcript, entries)));
  if (!differences.length && (isAmbiguous(source) || isAmbiguous(transcript) || HEARD_RANGE.test(transcript))) return { ...base, verdict: "HOLD", reason: "ambiguous_notation", differences };
  return { ...base, verdict: differences.length ? "HOLD" : "PASS", reason: differences.length ? "differences" : "match", differences };
}

/** A listener's decision on one exact clip: this file, saying this text, with these pronunciations. */
export type NarrationReview = { decision: "APPROVED" | "REJECTED"; reviewer: string; reviewedOn: string; assetSha256: string; sourceSha256: string; pronunciationVersion: string; note?: string };
/**
 * Account ids of people whose decision counts, from a private server setting so that no account id is in the repository.
 * Empty means nobody. Taking a person off the list also ends the pilot value of what they approved.
 */
export const narrationListeners = (setting: string | undefined = process.env.NARRATION_LISTENER_IDS): readonly string[] => (setting ?? "").split(",").map(id => id.trim()).filter(Boolean);
type StoredPart = { partNumber?: unknown; status?: unknown; storageUrl?: unknown; check?: Partial<NarrationCheck>; review?: Partial<NarrationReview> } | null;
export type NarrationLesson = { sourceText: string; contentVersion: string };
type Trust = { listeners: readonly string[]; entries: readonly PronunciationEntry[]; today: string };

/**
 * Why a lesson that needs narration is not pilot-ready. Empty means nothing blocks it. The parts must be exactly those the
 * lesson's current text needs, in order. Stored verdicts are not believed: each is worked out again from its transcript.
 */
export function narrationPilotBlockers(audio: { status: string; voice?: string; contentVersion?: string; audioParts?: unknown } | null | undefined, lesson: NarrationLesson,
  { listeners, entries, today }: Trust = { listeners: narrationListeners(), entries: PRONUNCIATIONS, today: new Date().toISOString().slice(0, 10) }): string[] {
  const text = lesson.sourceText.trim(), chunks = narrationSections(text, audio?.voice ?? PREVIOUS_VOICE), parts = Array.isArray(audio?.audioParts) ? (audio.audioParts as StoredPart[]) : [];
  if (!chunks.length) return ["narration_no_text"];
  if (audio?.status !== "GENERATED" || !parts.length) return ["narration_missing"];
  if (audio.contentVersion !== lesson.contentVersion) return ["narration_other_version"];
  if (parts.length !== chunks.length || parts.some((part, i) => part?.partNumber !== i + 1)) return ["narration_parts_do_not_match"];
  return parts.flatMap((part, i) => {
    const at = `part_${i + 1}`, file = readLessonAudioIntegrity(part), { check, review } = part!;
    if (part!.status !== "GENERATED" || typeof part!.storageUrl !== "string" || !part!.storageUrl || !/^[a-f0-9]{64}$/.test(file?.assetSha256 ?? "")) return [`narration_missing:${at}`];
    if (file!.sourceTextHash !== sha256Text(text)) return [`narration_other_text:${at}`];
    const now = checkNarration(chunks[i], typeof check?.transcript === "string" ? check.transcript : null, entries);
    if (review && review.assetSha256 === file!.assetSha256 && review.sourceSha256 === now.sourceSha256 && review.pronunciationVersion === now.pronunciationVersion &&
      listeners.includes(review.reviewer ?? "") && /^\d{4}-\d\d-\d\d$/.test(review.reviewedOn ?? "") && review.reviewedOn! <= today) {
      if (review.decision === "APPROVED") return [];
      if (review.decision === "REJECTED") return [`narration_rejected:${at}`];
    }
    if (!check || now.reason === "transcript_unavailable") return [`narration_unchecked:${at}`];
    if (check.version !== now.version || check.sourceSha256 !== now.sourceSha256 || check.pronunciationVersion !== now.pronunciationVersion || (check as { assetSha256?: unknown }).assetSha256 !== file!.assetSha256) return [`narration_check_not_for_this_clip:${at}`];
    if (now.verdict !== "PASS" || check.verdict !== "PASS") return [`narration_held:${at}`];
    return now.listenFor.length ? [`narration_names_not_heard:${at}`] : [];
  });
}

/**
 * A recording as a learner may see it. Only a finished one has addresses, and only when every clip in it is
 * cleared: a held, stopped or failed recording keeps its clips when it is later marked as out of date.
 */
export function learnerAudio<T extends { status: string; storageUrl: string | null; audioParts: unknown }>(audio: T) {
  return ["GENERATED", "STALE"].includes(audio.status) && isCleared(audio.audioParts) ? { ...audio, audioParts: learnerAudioParts(audio.audioParts) } : { ...audio, storageUrl: null, audioParts: null };
}
/** Clips from before statuses were stored have none. */
const isCleared = (parts: unknown): boolean => !Array.isArray(parts) || parts.every(part => !part?.status || part.status === "GENERATED");
/** What a learner's device needs to play a clip. Transcripts, verdicts and listeners' names stay on the server. */
export function learnerAudioParts(parts: unknown): unknown {
  if (!isCleared(parts)) return null;
  return Array.isArray(parts) ? parts.map(part => { if (!part || typeof part !== "object") return part; const { check: _check, review: _review, spokenSha256: _spoken, ...rest } = part as Record<string, unknown>; return rest; }) : parts;
}
