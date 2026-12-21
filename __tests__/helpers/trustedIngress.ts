import { NextRequest } from "next/server";
import { vi } from "vitest";

/**
 * A request as a real deployment receives it: the application is configured at the request's own origin (NEXTAUTH_URL)
 * and the request carries the matching Host header. Since c811bc28 (Atlas 4df75459), middleware refuses ingress whose
 * Host does not match the configured origin (and refuses all ingress when production has no usable origin). A bare
 * `new NextRequest(url)` carries no Host header, so tests written before that change were refused with 403 before the
 * code under test ran: in CI (NEXTAUTH_URL=http://localhost:3000) and in every NODE_ENV=production case.
 *
 * Use this ONLY where the test's subject is not ingress. The ingress refusal itself stays covered by
 * __tests__/security/trusted-app-origin.test.ts, which deliberately sends mismatched hosts.
 */
export function ingressRequest(input: string | URL, init: ConstructorParameters<typeof NextRequest>[1] = {}): NextRequest {
  const url = new URL(input);
  vi.stubEnv("NEXTAUTH_URL", url.origin);
  const headers = new Headers(init?.headers as HeadersInit | undefined);
  headers.set("host", url.host);
  return new NextRequest(url, { ...init, headers });
}

/** The same contract for a plain Request reaching a route handler behind assertSameOriginJson (CSRF, Atlas SR-05).
 *  Only the Host and configured origin are supplied: the test's own Origin, content type and fetch-site headers are
 *  kept exactly, so every CSRF refusal case still refuses. */
export function ingressPlainRequest(input: string | URL, init: RequestInit = {}): Request {
  const url = new URL(input);
  vi.stubEnv("NEXTAUTH_URL", url.origin);
  const headers = new Headers(init.headers);
  headers.set("host", url.host);
  return new Request(url, { ...init, headers });
}
