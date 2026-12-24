import { sha256Text } from "@/lib/audio/lessonAudioIntegrity";

/**
 * How narration should say names and Liberian words. An entry changes speech only once it is APPROVED by a fluent
 * Liberian adult, whose decision is recorded with it. `say` replaces the word in the text sent to the voice.
 * `heardAs`: spellings a transcriber may write for the correct sound, so the transcript check does not flag them.
 */
export type PronunciationEntry = { term: string; say: string; heardAs: readonly string[] } & (
  | { status: "PROPOSED" }
  | { status: "APPROVED"; approvedBy: string; approvedOn: string }
);
/**
 * The owner's own pronunciations, given on 2026-12-23 after hearing the test voices say these words wrongly.
 * Later that day the owner replaced the first spellings of Gbarnga, Gbarpolu and Kakata with the ones below.
 */
const BY_OWNER = { status: "APPROVED", approvedBy: "owner", approvedOn: "2026-12-23" } as const;
/**
 * Approved means "say it this way". No voice has been recorded with these spellings yet, so a listener must still
 * hear every clip that contains one.
 */
export const PRONUNCIATIONS: readonly PronunciationEntry[] = [
  { term: "Gbarnga", say: "Barn Ga", heardAs: [], ...BY_OWNER },
  { term: "Gbarpolu", say: "Bar po lu", heardAs: [], ...BY_OWNER },
  { term: "Grand Gedeh", say: "Grand Je deh", heardAs: [], ...BY_OWNER },
  { term: "Kakata", say: "Ka Ka Ta", heardAs: [], ...BY_OWNER },
  { term: "Dumboy", say: "Dum boy", heardAs: [], ...BY_OWNER },
  // Proposed by T1 on 2026-12-22 and not yet heard by a Liberian listener.
  { term: "Voinjama", say: "Voyn-jah-ma", heardAs: ["Voynjama"], status: "PROPOSED" },
];

/** Changes whenever any entry changes. Stored with each clip. A new version never makes existing audio stale. */
export const pronunciationVersion = (entries: readonly PronunciationEntry[] = PRONUNCIATIONS): string => `pron-${sha256Text(JSON.stringify(entries)).slice(0, 12)}`;

/** Whole words only, in one pass, so one entry never rewrites another's result. Also returns the listed words found. */
export function applyPronunciations(text: string, entries: readonly PronunciationEntry[] = PRONUNCIATIONS): { spoken: string; found: string[] } {
  if (!entries.length) return { spoken: text, found: [] };
  const byTerm = new Map(entries.map(entry => [entry.term.toLowerCase(), entry])), found = new Set<string>();
  const words = [...byTerm.keys()].sort((a, b) => b.length - a.length).map(term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const spoken = text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join("|")})(?![\\p{L}\\p{N}])`, "giu"), word => {
    const entry = byTerm.get(word.toLowerCase())!;
    found.add(entry.term);
    return entry.status === "APPROVED" ? entry.say : word;
  });
  return { spoken, found: [...found] };
}
