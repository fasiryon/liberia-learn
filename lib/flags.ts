/**
 * lib/flags.ts
 *
 * Async feature flags backed by Vercel Edge Config.
 * Edge Config updates propagate globally in < 1s — no redeploy required.
 *
 * Graceful fallback: when Edge Config is unavailable (missing env var,
 * network error) the `defaultValue` is returned, so the platform never
 * fails hard on a missing flag. Only a real true or false counts; any other stored value means off.
 *
 * Key convention: "feature_<name>". Vercel accepts only letters, digits, "_" and "-" in a key, so a key
 * with ":" is refused on every read (https://vercel.com/docs/global-config/global-config-limits).
 *
 * Add EDGE_CONFIG=<connection-string> to Vercel environment variables
 * (Vercel dashboard → Storage → Edge Config → your config item).
 */

import { get } from "@vercel/edge-config";

const reported = new Set<string>();

export async function getFlag(key: string, defaultValue = true): Promise<boolean> {
  try {
    const val: unknown = await get(key);
    if (typeof val === "boolean") return val;
    if (val === undefined) return defaultValue;
    // "false" is a text, and a text counts as true in code. Somebody set this switch by hand and got it wrong: off is the safe side.
    const wrong = `${key}:wrong`;
    if (!reported.has(wrong)) {
      reported.add(wrong);
      console.error(`[flags] ${key} holds something other than true or false; it is off until that is corrected`);
    }
    return false;
  } catch (error) {
    // Once per switch and process, without values: a switch nobody can read must not stay unnoticed.
    if (!reported.has(key)) {
      reported.add(key);
      console.error(`[flags] ${key} could not be read; using its default (${defaultValue}):`, error instanceof Error ? error.name : "unknown");
    }
    return defaultValue;
  }
}

// ── Named async flag helpers (Edge Config keys) ───────────────────────────────

/** Vercel accepts only letters, digits, "_" and "-" in a key, so a name with ":" can never be read. */
export const AI_TUTOR_FLAG = "feature_ai_tutor";

/**
 * The one off switch for the AI helper: every helper route, page and box asks it.
 * It is open only while the stored value is exactly `true`. A missing or other value, a missing
 * store and a failed read all mean closed.
 */
export async function isAiTutorFlagEnabled(): Promise<boolean> {
  try {
    return (await get(AI_TUTOR_FLAG)) === true;
  } catch (error) {
    console.error("[flags] the AI helper stays closed, because its switch could not be read:", error instanceof Error ? error.name : "unknown");
    return false;
  }
}

/** Live SMS delivery. Default ON. Edge key: feature_sms */
export async function isSmsFlagEnabled(): Promise<boolean> {
  return getFlag("feature_sms", true);
}

/** National league table. Default ON. Edge key: feature_league_table */
export async function isLeagueTableFlagEnabled(): Promise<boolean> {
  return getFlag("feature_league_table", true);
}

/** Verifiable student portfolio. Default ON. Edge key: feature_portfolio */
export async function isPortfolioFlagEnabled(): Promise<boolean> {
  return getFlag("feature_portfolio", true);
}

/** Google SSO for teachers. Default OFF. Edge key: feature_google_sso */
export async function isGoogleSsoFlagEnabled(): Promise<boolean> {
  return getFlag("feature_google_sso", false);
}
