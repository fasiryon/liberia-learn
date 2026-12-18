type OriginEnv = { NEXTAUTH_URL?: string; NODE_ENV?: string; VERCEL?: string };

export function getConfiguredAppOrigin(env: OriginEnv = process.env): string | null {
  const raw = env.NEXTAUTH_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.protocol === "http:" && (env.VERCEL || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return url.origin;
}

/** Re-bases a same-application redirect onto the configured origin, keeping its path, query and fragment. */
export function withTrustedOrigin(url: URL, env: OriginEnv = process.env): URL {
  const origin = getConfiguredAppOrigin(env);
  if (!origin) {
    if (env.NEXTAUTH_URL || env.NODE_ENV === "production" || env.VERCEL) throw new Error("Invalid application origin");
    return url;
  }
  const target = new URL(origin);
  target.pathname = url.pathname;
  target.search = url.search;
  target.hash = url.hash;
  if (target.origin !== origin) throw new Error("Invalid redirect origin");
  return target;
}

/** Host verifies ingress against configuration. Never derive trust from forwarded headers. */
export function trustedIngressOrigin(req: Request): string | null {
  const origin = getConfiguredAppOrigin();
  if (!origin) {
    if (process.env.NEXTAUTH_URL || process.env.NODE_ENV === "production" || process.env.VERCEL) return null;
    return new URL(req.url).origin;
  }
  const host = req.headers.get("host");
  return host?.toLowerCase() === new URL(origin).host ? origin : null;
}
