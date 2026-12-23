import { PRONUNCIATIONS, applyPronunciations, pronunciationVersion, type PronunciationEntry } from "@/lib/audio/pronunciationDictionary";

/**
 * Compares what a clip says with what the lesson says. Any added, missing or changed word or number holds the clip for a
 * person. When unsure it holds: a false hold costs a listener a minute, a false pass teaches a child something wrong.
 */
export const NARRATION_CHECK_VERSION = "narration-check/1.0.0";
export type NarrationDifference = { kind: "added" | "missing" | "changed"; expected: string; heard: string; number: boolean };
export type NarrationCheck = {
  version: string; pronunciationVersion: string; verdict: "PASS" | "HOLD"; reason: "match" | "differences" | "transcript_unavailable";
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
  [/</g, " is less than "], [/>/g, " is greater than "], [/(\d|\s)[−–](?=\s?\d)/g, "$1 minus "], [/(\s)-(?=\s?\d)/g, "$1minus "]];

/** The words a reader would say, in one spelling: numbers become words, symbols become names, punctuation goes. */
export function spokenWords(text: string): string[] {
  let s = text.replace(/½/g, " 1/2 ").replace(/¼/g, " 1/4 ").replace(/¾/g, " 3/4 ").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’‘]/g, "'");
  s = s.replace(/(\d),(?=\d{3}(?!\d))/g, "$1").replace(/(us|l)?\$\s?(\d+(?:\.\d+)?)/g, (_, country, amount) => `${amount} ${country === "l" ? "liberian " : country === "us" ? "us " : ""}dollars`);
  s = s.replace(/(?<![\d./])(\d{1,3})\/(\d{1,3})(?![\d/])/g, (_, a, b) => ` ${fraction(+a, +b)} `);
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
  const base = { version: NARRATION_CHECK_VERSION, pronunciationVersion: pronunciationVersion(entries), listenFor: applyPronunciations(source, entries).found };
  if (!transcript?.trim()) return { ...base, verdict: "HOLD", reason: "transcript_unavailable", differences: [] };
  const differences = align(spokenWords(unifyNames(source, entries)), spokenWords(unifyNames(transcript, entries)));
  return { ...base, verdict: differences.length ? "HOLD" : "PASS", reason: differences.length ? "differences" : "match", differences };
}

export type NarrationReview = { decision: "APPROVED" | "REJECTED"; reviewer: string; reviewedOn: string; assetSha256: string };
type ReviewablePart = { partNumber?: unknown; status?: unknown; assetSha256?: unknown; check?: NarrationCheck; review?: NarrationReview };
/**
 * Why a lesson that needs narration cannot be pilot-ready. Empty means nothing blocks it. Audio made before this check
 * keeps playing, but needs a check or a listener's approval of that exact file before a pilot.
 */
export function narrationPilotBlockers(audio: { status: string; audioParts?: unknown } | null | undefined): string[] {
  const parts = Array.isArray(audio?.audioParts) ? (audio!.audioParts as ReviewablePart[]) : [];
  if (audio?.status !== "GENERATED" || !parts.length) return ["narration_missing"];
  return parts.flatMap((part, i) => {
    const at = `part_${Number(part?.partNumber) || i + 1}`, review = part?.review;
    if (part?.status !== "GENERATED" || typeof part.assetSha256 !== "string") return [`narration_missing:${at}`];
    if (review && review.assetSha256 === part.assetSha256 && review.reviewer) return review.decision === "APPROVED" ? [] : [`narration_rejected:${at}`];
    if (!part.check) return [`narration_unchecked:${at}`];
    if (part.check.verdict !== "PASS") return [`narration_held:${at}`];
    return part.check.listenFor.length ? [`narration_names_not_heard:${at}`] : [];
  });
}
