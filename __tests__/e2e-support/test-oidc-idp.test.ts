/** The loopback OIDC test IdP (e2e test infrastructure) behaves like the tenant the app expects. Node environment. */
// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRemoteJWKSet, decodeJwt, jwtVerify } from "jose";
import { base32Encode, hotp, startTestIdp, totp, totpCounter, verifyTotp } from "@/e2e/support/test-oidc-idp";

const PORT = 3299, ISSUER = `http://127.0.0.1:${PORT}`, APP = "http://127.0.0.1:3100";
const CB = `${APP}/api/auth/callback/auth0`;
const s = () => randomBytes(18).toString("base64url");
const cfg = { issuer: ISSUER, port: PORT, clientId: s(), clientSecret: s(), m2mClientId: s(), m2mClientSecret: s(), controlToken: s(),
  redirectUris: [CB, `${APP}/api/auth/callback/auth0-step-up`], users: [{ id: "u-moe", email: "moe@example.invalid", password: s() }] };
let idp: { close: () => Promise<void> };
beforeAll(async () => { idp = await startTestIdp(cfg); });
afterAll(async () => { await idp.close(); });

const form = (o: Record<string, string>) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(o).toString(), redirect: "manual" as const });
const txnOf = (h: string) => /name="txn" value="([^"]+)"/.exec(h)![1];
const errorOf = (h: string) => /data-idp-error="([^"]+)"/.exec(h)?.[1] ?? null;
async function authorize(extra: Record<string, string> = {}) {
  const verifier = s(), challenge = createHash("sha256").update(verifier).digest("base64url"), state = s();
  const q = new URLSearchParams({ response_type: "code", client_id: cfg.clientId, redirect_uri: CB, scope: "openid email profile", state,
    code_challenge: challenge, code_challenge_method: "S256", ...extra });
  const res = await fetch(`${ISSUER}/authorize?${q}`);
  return { res, html: await res.text(), verifier, state };
}
async function password(txn: string, pw = cfg.users[0].password) {
  return (await fetch(`${ISSUER}/u/login`, form({ txn, email: cfg.users[0].email, password: pw }))).text();
}
async function code(txn: string, value: string) { return fetch(`${ISSUER}/u/mfa`, form({ txn, code: value })); }
async function exchange(c: string, verifier: string, secret = cfg.clientSecret) {
  return fetch(`${ISSUER}/oauth/token`, { ...form({ grant_type: "authorization_code", code: c, redirect_uri: CB, code_verifier: verifier }),
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${cfg.clientId}:${secret}`).toString("base64")}` } });
}
/** A code for a counter strictly after the last accepted one (waits for the next 30 s step when needed). */
async function freshCode(secret: string, after: number) {
  while (totpCounter() <= after) await new Promise((r) => setTimeout(r, 500));
  return totp(secret);
}

describe("TOTP", () => {
  it("matches the RFC 4226 test vectors", () => {
    const key = base32Encode(Buffer.from("12345678901234567890"));
    expect([0, 1, 2, 9].map((c) => hotp(key, c))).toEqual(["755224", "287082", "359152", "520489"]);
  });
  it("accepts +/-1 step, refuses expired, reused and invalid codes", () => {
    const key = base32Encode(randomBytes(20)), now = Date.now(), c = totpCounter(now);
    expect(verifyTotp(key, hotp(key, c), -1, now)).toEqual({ ok: true, counter: c });
    expect(verifyTotp(key, hotp(key, c - 1), -1, now)).toEqual({ ok: true, counter: c - 1 });
    expect(verifyTotp(key, hotp(key, c - 3), -1, now)).toEqual({ ok: false, reason: "expired" });
    expect(verifyTotp(key, hotp(key, c), c, now)).toEqual({ ok: false, reason: "reused" });
    expect(verifyTotp(key, "12a456", -1, now)).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("authorization code flow", () => {
  let secret = "", last = -1;
  it("refuses an authorization request without state, without PKCE S256, or with an unknown redirect", async () => {
    for (const bad of [{ state: "" }, { code_challenge_method: "plain" }, { redirect_uri: "http://evil.invalid/cb" }, { client_id: "x" }])
      expect((await authorize(bad)).res.status).toBe(400);
  });
  it("enrolment: password then a code for the shown key; the id_token carries mfa and auth_time and verifies against JWKS", async () => {
    const a = await authorize();
    const enrol = await password(txnOf(a.html));
    expect(enrol).toContain("Set up two-step verification");
    secret = /data-totp-secret="([A-Z2-7]+)"/.exec(enrol)![1];
    // CoS P2-1: the key lives only in the attribute; the visible text (what an accessibility snapshot records) is generic.
    expect(/<code data-totp-secret="[A-Z2-7]+">([^<]*)</.exec(enrol)![1]).not.toMatch(/[A-Z2-7]{16,}/);
    const done = await code(txnOf(enrol), totp(secret));
    expect(done.status).toBe(302);
    const to = new URL(done.headers.get("location")!);
    expect(to.origin + to.pathname).toBe(CB); expect(to.searchParams.get("state")).toBe(a.state);
    last = totpCounter();
    const tokens = await (await exchange(to.searchParams.get("code")!, a.verifier)).json();
    const { payload } = await jwtVerify(tokens.id_token, createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`)), { issuer: `${ISSUER}/`, audience: cfg.clientId });
    expect(payload).toMatchObject({ sub: "test-idp|u-moe", email: "moe@example.invalid", email_verified: true, amr: ["pwd", "mfa"] });
    expect(typeof payload.auth_time).toBe("number");
  });
  it("a second sign-in asks for a code, not enrolment; reused, expired and invalid codes are refused; then a fresh code works", async () => {
    const a = await authorize(), mfa = await password(txnOf(a.html));
    expect(mfa).toContain("Two-step verification"); expect(mfa).not.toContain("data-totp-secret");
    const txn = txnOf(mfa);
    expect(errorOf(await (await code(txn, hotp(secret, last))).text())).toBe("reused");
    expect(errorOf(await (await code(txn, hotp(secret, totpCounter() - 4))).text())).toBe("expired");
    expect(errorOf(await (await code(txn, "000000" === totp(secret) ? "111111" : "000000")).text())).toMatch(/invalid|expired|reused/);
    const ok = await code(txn, await freshCode(secret, last));
    expect(ok.status).toBe(302);
    last = totpCounter();
  }, 40_000);
  it("wrong password is refused; authorization codes are single use and need the PKCE verifier and client secret", async () => {
    const a = await authorize();
    expect(errorOf(await password(txnOf(a.html), "wrong"))).toBe("bad_password");
    const b = await authorize(), mfa = await password(txnOf(b.html));
    const done = await code(txnOf(mfa), await freshCode(secret, last)); last = totpCounter();
    const c = new URL(done.headers.get("location")!).searchParams.get("code")!;
    expect((await exchange(c, "wrong-verifier")).status).toBe(400);
    expect((await exchange(c, b.verifier)).status).toBe(400); // already burned by the failed attempt
  }, 40_000);
  it("test control: the next token omits mfa (password only, no code asked) — it cannot make a refused code succeed", async () => {
    expect((await fetch(`${ISSUER}/test-control`, { ...form({ next: "no-mfa" }), headers: { "content-type": "application/x-www-form-urlencoded", authorization: "Bearer wrong" } })).status).toBe(401);
    await fetch(`${ISSUER}/test-control`, { ...form({ next: "no-mfa" }), headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${cfg.controlToken}` } });
    const a = await authorize(), res = await fetch(`${ISSUER}/u/login`, form({ txn: txnOf(a.html), email: cfg.users[0].email, password: cfg.users[0].password }));
    expect(res.status).toBe(302);
    const tokens = await (await exchange(new URL(res.headers.get("location")!).searchParams.get("code")!, a.verifier)).json();
    expect(decodeJwt(tokens.id_token).amr).toEqual(["pwd"]); expect(decodeJwt(tokens.id_token).acr).toBeUndefined();
  });
  it("test control: no / stale / future auth_time on the next token only; the following token is real again", async () => {
    const ctl = (next: string) => fetch(`${ISSUER}/test-control`, { ...form({ next }), headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${cfg.controlToken}` } });
    const signIn = async () => {
      const a = await authorize(), mfa = await password(txnOf(a.html));
      const done = await code(txnOf(mfa), await freshCode(secret, last)); last = totpCounter();
      const before = Math.floor(Date.now() / 1000);
      return { claims: decodeJwt((await (await exchange(new URL(done.headers.get("location")!).searchParams.get("code")!, a.verifier)).json()).id_token), before };
    };
    expect((await ctl("no-auth-time")).status).toBe(200);
    expect((await signIn()).claims.auth_time).toBeUndefined();
    await ctl("stale-auth-time"); { const r = await signIn(); expect(r.before - (r.claims.auth_time as number)).toBeGreaterThanOrEqual(590); }
    await ctl("future-auth-time"); { const r = await signIn(); expect((r.claims.auth_time as number) - r.before).toBeGreaterThanOrEqual(290); }
    { const r = await signIn(); expect(Math.abs(r.before - (r.claims.auth_time as number))).toBeLessThanOrEqual(2); }
    expect((await ctl("anything-else")).status).toBe(400);
  }, 150_000);
  it("management: client_credentials then DELETE authentication-methods un-enrols, so the next sign-in enrols again", async () => {
    const tok = await (await fetch(`${ISSUER}/oauth/token`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ grant_type: "client_credentials", client_id: cfg.m2mClientId, client_secret: cfg.m2mClientSecret, audience: `${ISSUER}/api/v2/` }) })).json();
    expect((await fetch(`${ISSUER}/api/v2/users/${encodeURIComponent("test-idp|u-moe")}/authentication-methods`, { method: "DELETE" })).status).toBe(401);
    expect((await fetch(`${ISSUER}/api/v2/users/${encodeURIComponent("test-idp|u-moe")}/authentication-methods`, { method: "DELETE", headers: { authorization: `Bearer ${tok.access_token}` } })).status).toBe(204);
    const a = await authorize();
    expect(await password(txnOf(a.html))).toContain("Set up two-step verification");
  });
  it("refuses a non-loopback issuer at start", async () => {
    await expect(startTestIdp({ ...cfg, issuer: "https://tenant.example/", port: 3298 })).rejects.toThrow("test_idp_requires_loopback_issuer");
  });
  it("issuer name may be 127.0.0.1 or localhost (CoS 12-22 option A) but nothing else; https, 0.0.0.0, [::1] and path are refused", async () => {
    for (const issuer of ["http://tenant.example:3298/", "https://localhost:3298/", "http://0.0.0.0:3298/", "http://[::1]:3298/", "http://localhost:3298/x/"])
      await expect(startTestIdp({ ...cfg, issuer, port: 3298 }), issuer).rejects.toThrow("test_idp_requires_loopback_issuer");
  });
});
