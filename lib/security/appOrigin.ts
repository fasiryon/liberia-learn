/**
 * Trusted application origin (CoS, Atlas 12-17). The operator-configured NEXTAUTH_URL is the only source; request
 * headers (Host, X-Forwarded-*) are never consulted. A server that does not know its public host (for example a
 * standalone server that falls back to "localhost") would otherwise build redirects and CSRF expectations from the
 * wrong origin. Absent or unusable configuration returns null and callers keep their previous request-derived origin.
 */
type OriginEnv = { NEXTAUTH_URL?: string };

export function getConfiguredAppOrigin(env: OriginEnv = process.env): string | null {
  const raw = env.NEXTAUTH_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  return url.origin;
}

/** Re-bases a same-application redirect onto the configured origin, keeping its path, query and fragment. */
export function withTrustedOrigin(url: URL, env: OriginEnv = process.env): URL {
  const origin = getConfiguredAppOrigin(env);
  if (!origin) return url;
  return new URL(`${url.pathname}${url.search}${url.hash}`, origin);
}
