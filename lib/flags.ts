/**
 * lib/flags.ts
 *
 * Async feature flags backed by Vercel Edge Config.
 * Edge Config updates propagate globally in < 1s — no redeploy required.
 *
 * Graceful fallback: when Edge Config is unavailable (missing env var,
 * network error) the `defaultValue` is returned, so the platform never
 * fails hard on a missing flag.
 *
 * Key convention: "feature:<name>"  e.g. "feature:ai_tutor"
 *
 * Add EDGE_CONFIG=<connection-string> to Vercel environment variables
 * (Vercel dashboard → Storage → Edge Config → your config item).
 */

import { get } from "@vercel/edge-config";

export async function getFlag(key: string, defaultValue = true): Promise<boolean> {
  try {
    const val = await get<boolean>(key);
    return val ?? defaultValue;
  } catch {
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

/** Live SMS delivery. Default ON. Edge key: feature:sms */
export async function isSmsFlagEnabled(): Promise<boolean> {
  return getFlag("feature:sms", true);
}

/** National league table. Default ON. Edge key: feature:league_table */
export async function isLeagueTableFlagEnabled(): Promise<boolean> {
  return getFlag("feature:league_table", true);
}

/** Verifiable student portfolio. Default ON. Edge key: feature:portfolio */
export async function isPortfolioFlagEnabled(): Promise<boolean> {
  return getFlag("feature:portfolio", true);
}

/** Google SSO for teachers. Default OFF. Edge key: feature:google_sso */
export async function isGoogleSsoFlagEnabled(): Promise<boolean> {
  return getFlag("feature:google_sso", false);
}
