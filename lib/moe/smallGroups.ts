/** The Ministry sees an average only when at least this many different pupils stand behind it. */
export const MIN_PUPILS = 5;

/** Counts pupils, not tries and not enrolment. A result with no known pupil does not count. */
export const enoughPupils = (pupils: Iterable<string | null | undefined>) => new Set([...pupils].filter(Boolean)).size >= MIN_PUPILS;

/** A county with results from one to four pupils shows nothing. */
export const tooFewAssessed = (pupils: number | undefined) => pupils !== undefined && pupils > 0 && pupils < MIN_PUPILS;
