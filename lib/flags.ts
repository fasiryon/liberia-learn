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
    const val = await get<boolean>(key);
    return val ?? defaultValue;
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

/**
 * AI Tutor Edge Config kill-switch. Default ON (env var AI_TUTOR_ENABLED already
 * gates the feature; this flag lets ops disable instantly without redeploy).
 * Edge key: feature_ai_tutor
 */
export async function isAiTutorFlagEnabled(): Promise<boolean> {
  return getFlag("feature_ai_tutor", true);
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
