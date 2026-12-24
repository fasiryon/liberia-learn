/**
 * LOOPBACK-ONLY OIDC TEST IDENTITY PROVIDER (owner decision 2026-12-16, CoS ruling R1). Test infrastructure, never app
 * code: it stands in for the Auth0 TENANT so the APP's unchanged two-step enforcement (Auth0Provider, acr_values, the
 * amr "mfa" check, step-up, freshness, revocation, recovery) runs end to end in the disposable local browser run.
 *
 *   - Binds 127.0.0.1 only and refuses a non-loopback issuer. Never imported by application code.
 *   - Password, then TOTP (RFC 6238, SHA-1, 6 digits, 30 s). The enrollment seed is generated per run IN MEMORY.
 *   - ID tokens are RS256 (per-run key, JWKS) and carry amr ["pwd","mfa"] and auth_time ONLY after a valid code.
 *   - Refuses invalid, expired (outside +/-1 step) and reused (counter <= last used) codes. Authorization codes are
 *     single-use and expire after 60 s. state and PKCE S256 are required; a nonce, if sent, is bound and echoed.
 *   - Implements the two Auth0 Management calls the app's recovery route makes (client_credentials token, then DELETE
 *     authentication-methods), which un-enrol the user so the next sign-in must enrol again.
 *   - Test control (per-run bearer): the NEXT token is issued without "mfa", without auth_time, with a STALE
 *     auth_time (10 minutes old) or a FUTURE auth_time (5 minutes ahead), so the app's own refusals are exercised.
 *     It can never make a refused code succeed. Otherwise auth_time is the real moment the factor was verified.
 *
 * HONEST SCOPE: this proves the APP's enforcement. It does not prove Auth0's own factor behaviour, which needs a real
 * tenant (owner item 5, not authorized). Secrets (passwords, seeds, client secrets) come from the environment or are
 * generated here, and are never logged.
 */
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const MFA_ACR = "http://schemas.openid.net/pape/policies/2007/06/multi-factor";
const STEP = 30;

// ---- TOTP (RFC 4226 / 6238) -------------------------------------------------------------------------------------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(text: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of text.replace(/=+$/, "").toUpperCase()) {
    const i = B32.indexOf(ch); if (i < 0) throw new Error("invalid_base32");
    value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export function hotp(secretB32: string, counter: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", base32Decode(secretB32)).update(msg).digest();
  const o = mac[mac.length - 1] & 15;
  return String(((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, "0");
}
export const totpCounter = (ms = Date.now()) => Math.floor(ms / 1000 / STEP);
export const totp = (secretB32: string, ms = Date.now()) => hotp(secretB32, totpCounter(ms));

type Verdict = { ok: true; counter: number } | { ok: false; reason: "invalid" | "expired" | "reused" };
/** Older than the +/-1 step window = expired; inside the window but at or below the last accepted counter = reused. */
export function verifyTotp(secretB32: string, code: string, lastCounter: number, now = Date.now()): Verdict {
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "invalid" };
  const cur = totpCounter(now);
  for (let c = cur + 1; c >= cur - 10; c--) {
    const a = Buffer.from(hotp(secretB32, c)), b = Buffer.from(code);
    if (!timingSafeEqual(a, b)) continue;
    if (c < cur - 1) return { ok: false, reason: "expired" };
    return c <= lastCounter ? { ok: false, reason: "reused" } : { ok: true, counter: c };
  }
  return { ok: false, reason: "invalid" };
}

// ---- state ------------------------------------------------------------------------------------------------------
type IdpUser = { id: string; email: string; password: string; sub: string; secret: string | null; pending: string | null; lastCounter: number };
type Txn = { clientId: string; redirectUri: string; state: string; nonce?: string; challenge: string; stage: "password" | "enroll" | "mfa"; email?: string; at: number };
type Grant = { clientId: string; redirectUri: string; challenge: string; nonce?: string; user: IdpUser; authTime: number | null; mfa: boolean; expiresAt: number };

export type IdpConfig = {
  issuer: string; port: number; clientId: string; clientSecret: string; m2mClientId: string; m2mClientSecret: string;
  controlToken: string; redirectUris: string[]; users: Array<{ id: string; email: string; password: string }>;
};

const html = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function body(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) { size += (chunk as Buffer).length; if (size > 64 * 1024) throw new Error("body_too_large"); chunks.push(chunk as Buffer); }
  const raw = Buffer.concat(chunks).toString("utf8");
  if ((req.headers["content-type"] ?? "").includes("application/json")) { const j = raw ? JSON.parse(raw) : {}; return Object.fromEntries(Object.entries(j).map(([k, v]) => [k, String(v)])); }
  return Object.fromEntries(new URLSearchParams(raw));
}
const send = (res: ServerResponse, status: number, type: string, text: string, extra: Record<string, string> = {}) => {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...extra }); res.end(text);
};
const json = (res: ServerResponse, status: number, value: unknown) => send(res, status, "application/json", JSON.stringify(value));

export async function startTestIdp(cfg: IdpConfig) {
  const issuerUrl = new URL(cfg.issuer);
  // The issuer NAME may be 127.0.0.1 or localhost (CoS 12-22 option A: same site as the app origin); the bind stays 127.0.0.1.
  if (issuerUrl.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(issuerUrl.hostname) || Number(issuerUrl.port) !== cfg.port || issuerUrl.pathname !== "/")
    throw new Error("test_idp_requires_loopback_issuer");
  const issuer = cfg.issuer.replace(/\/$/, "");
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const kid = randomUUID(), jwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" };
  const users = new Map(cfg.users.map((u) => [u.email.toLowerCase(), { ...u, email: u.email.toLowerCase(), sub: `test-idp|${u.id}`, secret: null, pending: null, lastCounter: -1 } as IdpUser]));
  const txns = new Map<string, Txn>(), grants = new Map<string, Grant>(), tokens = new Map<string, { sub?: string; m2m?: true; exp: number }>();
  const control: { noMfaNext: boolean; authTimeNext: "real" | "none" | "stale" | "future" } = { noMfaNext: false, authTimeNext: "real" };
  const secretEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  function page(res: ServerResponse, txnId: string, txn: Txn, error?: string) {
    const alert = error ? `<p role="alert" data-idp-error="${error}">${{ bad_password: "Wrong email or password.", invalid: "That code is not valid.", expired: "That code has expired.", reused: "That code was already used." }[error] ?? "Sign-in failed."}</p>` : "";
    const hidden = `<input type="hidden" name="txn" value="${txnId}">`;
    if (txn.stage === "password") return send(res, 200, "text/html", html("Test identity provider sign-in", `${alert}<form method="post" action="/u/login">${hidden}
      <label>Email <input name="email" type="email" autocomplete="off" required></label>
      <label>Password <input name="password" type="password" autocomplete="off" required></label><button type="submit">Continue</button></form>`));
    const user = users.get(txn.email!)!;
    if (txn.stage === "enroll") {
      user.pending ??= base32Encode(randomBytes(20));
      return send(res, 200, "text/html", html("Set up two-step verification", `${alert}<p>Add this key to your authenticator app, then enter the 6-digit code.</p>
        <code data-totp-secret="${esc(user.pending)}">Setup key issued (hidden in test mode)</code><form method="post" action="/u/mfa">${hidden}
        <label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code" required></label><button type="submit">Verify</button></form>`));
    }
    return send(res, 200, "text/html", html("Two-step verification", `${alert}<form method="post" action="/u/mfa">${hidden}
      <label>Code <input name="code" inputmode="numeric" autocomplete="one-time-code" required></label><button type="submit">Verify</button></form>`));
  }

  async function idToken(g: Grant) {
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = { email: g.user.email, email_verified: true, name: g.user.email, amr: g.mfa ? ["pwd", "mfa"] : ["pwd"],
      ...(g.mfa ? { acr: MFA_ACR } : {}), ...(g.authTime !== null ? { auth_time: g.authTime } : {}), ...(g.nonce ? { nonce: g.nonce } : {}) };
    return new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid }).setIssuer(`${issuer}/`).setAudience(g.clientId)
      .setSubject(g.user.sub).setIssuedAt(now).setExpirationTime(now + 300).sign(privateKey);
  }

  function finish(res: ServerResponse, txnId: string, txn: Txn, user: IdpUser, mfa: boolean) {
    txns.delete(txnId);
    const code = randomBytes(24).toString("base64url");
    const verifiedAt = Math.floor(Date.now() / 1000); // the moment the password (and factor, when given) was verified
    const authTime = { real: verifiedAt, none: null, stale: verifiedAt - 600, future: verifiedAt + 300 }[control.authTimeNext];
    control.authTimeNext = "real";
    grants.set(code, { clientId: txn.clientId, redirectUri: txn.redirectUri, challenge: txn.challenge, nonce: txn.nonce, user, authTime, mfa, expiresAt: Date.now() + 60_000 });
    const to = new URL(txn.redirectUri); to.searchParams.set("code", code); to.searchParams.set("state", txn.state);
    send(res, 302, "text/plain", "", { location: to.toString() });
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", issuer), path = url.pathname;
      if (req.method === "GET" && path === "/.well-known/openid-configuration") return json(res, 200, {
        issuer: `${issuer}/`, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/oauth/token`,
        userinfo_endpoint: `${issuer}/userinfo`, jwks_uri: `${issuer}/.well-known/jwks.json`, response_types_supported: ["code"],
        subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256"], scopes_supported: ["openid", "email", "profile"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"], code_challenge_methods_supported: ["S256"],
        acr_values_supported: [MFA_ACR], claims_supported: ["sub", "email", "email_verified", "name", "amr", "acr", "auth_time", "nonce"] });
      if (req.method === "GET" && path === "/.well-known/jwks.json") return json(res, 200, { keys: [jwk] });

      if (req.method === "GET" && path === "/authorize") {
        const p = url.searchParams;
        if (p.get("response_type") !== "code" || p.get("client_id") !== cfg.clientId || !cfg.redirectUris.includes(p.get("redirect_uri") ?? "") ||
          !p.get("state") || p.get("code_challenge_method") !== "S256" || !p.get("code_challenge") || !(p.get("scope") ?? "").split(" ").includes("openid"))
          return send(res, 400, "text/plain", "invalid_authorization_request");
        const txnId = randomBytes(18).toString("base64url");
        const txn: Txn = { clientId: cfg.clientId, redirectUri: p.get("redirect_uri")!, state: p.get("state")!, nonce: p.get("nonce") ?? undefined,
          challenge: p.get("code_challenge")!, stage: "password", at: Date.now() };
        txns.set(txnId, txn);
        return page(res, txnId, txn);
      }
      if (req.method === "POST" && (path === "/u/login" || path === "/u/mfa")) {
        const f = await body(req), txn = txns.get(f.txn ?? "");
        if (!txn || Date.now() - txn.at > 10 * 60_000) return send(res, 400, "text/plain", "unknown_or_expired_transaction");
        if (path === "/u/login") {
          if (txn.stage !== "password") return send(res, 400, "text/plain", "wrong_stage");
          const user = users.get((f.email ?? "").trim().toLowerCase());
          if (!user || !secretEq(f.password ?? "", user.password)) return page(res, f.txn, txn, "bad_password");
          txn.email = user.email;
          if (control.noMfaNext) { control.noMfaNext = false; return finish(res, f.txn, txn, user, false); }
          txn.stage = user.secret ? "mfa" : "enroll";
          return page(res, f.txn, txn);
        }
        if (txn.stage === "password") return send(res, 400, "text/plain", "wrong_stage");
        const user = users.get(txn.email!)!, secret = txn.stage === "enroll" ? user.pending! : user.secret!;
        const verdict = verifyTotp(secret, (f.code ?? "").trim(), user.lastCounter);
        if (!verdict.ok) return page(res, f.txn, txn, (verdict as Extract<Verdict, { ok: false }>).reason);
        user.lastCounter = verdict.counter;
        if (txn.stage === "enroll") { user.secret = user.pending; user.pending = null; }
        return finish(res, f.txn, txn, user, true);
      }

      if (req.method === "POST" && path === "/oauth/token") {
        const f = await body(req);
        let clientId = f.client_id, clientSecret = f.client_secret;
        const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "");
        if (basic) { const [id, sec] = Buffer.from(basic[1], "base64").toString("utf8").split(":"); clientId = decodeURIComponent(id); clientSecret = decodeURIComponent(sec ?? ""); }
        if (f.grant_type === "client_credentials") {
          if (clientId !== cfg.m2mClientId || !secretEq(clientSecret ?? "", cfg.m2mClientSecret) || f.audience !== `${issuer}/api/v2/`)
            return json(res, 401, { error: "invalid_client" });
          const at = randomBytes(24).toString("base64url"); tokens.set(at, { m2m: true, exp: Date.now() + 300_000 });
          return json(res, 200, { access_token: at, token_type: "Bearer", expires_in: 300 });
        }
        if (f.grant_type !== "authorization_code") return json(res, 400, { error: "unsupported_grant_type" });
        if (clientId !== cfg.clientId || !secretEq(clientSecret ?? "", cfg.clientSecret)) return json(res, 401, { error: "invalid_client" });
        const g = grants.get(f.code ?? ""); grants.delete(f.code ?? ""); // single use, even when the exchange fails
        if (!g || g.expiresAt < Date.now() || g.clientId !== clientId || g.redirectUri !== f.redirect_uri) return json(res, 400, { error: "invalid_grant" });
        if (createHash("sha256").update(f.code_verifier ?? "").digest("base64url") !== g.challenge) return json(res, 400, { error: "invalid_grant" });
        const at = randomBytes(24).toString("base64url"); tokens.set(at, { sub: g.user.sub, exp: Date.now() + 300_000 });
        return json(res, 200, { access_token: at, token_type: "Bearer", expires_in: 300, scope: "openid email profile", id_token: await idToken(g) });
      }
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1], tok = bearer ? tokens.get(bearer) : undefined;
      if (req.method === "GET" && path === "/userinfo") {
        const user = tok?.sub && tok.exp > Date.now() ? [...users.values()].find((u) => u.sub === tok.sub) : undefined;
        return user ? json(res, 200, { sub: user.sub, email: user.email, email_verified: true, name: user.email }) : json(res, 401, { error: "invalid_token" });
      }
      const mgmt = /^\/api\/v2\/users\/([^/]+)\/authentication-methods$/.exec(path);
      if (req.method === "DELETE" && mgmt) {
        if (!tok?.m2m || tok.exp <= Date.now()) return json(res, 401, { error: "invalid_token" });
        const user = [...users.values()].find((u) => u.sub === decodeURIComponent(mgmt[1]));
        if (!user) return json(res, 404, { error: "not_found" });
        user.secret = null; user.pending = null; // the next sign-in must enrol again
        return send(res, 204, "text/plain", "");
      }
      if (req.method === "POST" && path === "/test-control") {
        if (!secretEq(bearer ?? "", cfg.controlToken)) return json(res, 401, { error: "unauthorized" });
        const f = await body(req);
        if (f.next === "no-mfa") control.noMfaNext = true;
        else if (f.next === "no-auth-time") control.authTimeNext = "none";
        else if (f.next === "stale-auth-time") control.authTimeNext = "stale";
        else if (f.next === "future-auth-time") control.authTimeNext = "future";
        else return json(res, 400, { error: "unknown_control" });
        return json(res, 200, { ok: true });
      }
      return send(res, 404, "text/plain", "not_found");
    } catch {
      return send(res, 400, "text/plain", "bad_request"); // never echo request content
    }
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(cfg.port, "127.0.0.1", () => resolve()); });
  return { close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** CLI: configuration only from the environment (generated per run by scripts/e2e/run-demo-world.ts). */
if (process.argv[1] && /test-oidc-idp\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  const env = process.env, need = (k: string) => { const v = env[k]; if (!v) throw new Error(`missing ${k}`); return v; };
  const issuer = need("AUTH0_ISSUER"), port = Number(new URL(issuer).port);
  const passwords = { ...JSON.parse(need("DEMO_WORLD_SYNTHETIC_PASSWORDS")), ...JSON.parse(env.TEST_IDP_EXTRA_PASSWORDS || "{}") } as Record<string, string>;
  const directory = JSON.parse(need("TEST_IDP_USERS")) as Array<{ key: string; id: string; email: string }>;
  startTestIdp({ issuer, port, clientId: need("AUTH0_CLIENT_ID"), clientSecret: need("AUTH0_CLIENT_SECRET"),
    m2mClientId: need("AUTH0_M2M_CLIENT_ID"), m2mClientSecret: need("AUTH0_M2M_CLIENT_SECRET"), controlToken: need("TEST_IDP_CONTROL_TOKEN"),
    redirectUris: ["auth0", "auth0-step-up"].map((p) => `${need("NEXTAUTH_URL").replace(/\/$/, "")}/api/auth/callback/${p}`),
    users: directory.map((u) => { if (!passwords[u.key]) throw new Error("missing_password"); return { id: u.id, email: u.email, password: passwords[u.key] }; }) })
    .then(() => process.stdout.write("test-idp ready\n"))
    .catch((e) => { process.stderr.write(`test-idp failed: ${e instanceof Error ? e.message : "error"}\n`); process.exit(1); });
}
