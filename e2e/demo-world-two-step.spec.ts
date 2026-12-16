/**
 * ENFORCED TWO-STEP AUTHENTICATION in the two-school demo world (owner decision 2026-12-16, items 1, 3, 6, 7).
 * Run ONLY by scripts/e2e/run-demo-world.ts phase 2: PRIVILEGED_MFA_ENFORCEMENT_ENABLED=true and AUTH0_ISSUER pointing
 * at the loopback OIDC test IdP (e2e/support/test-oidc-idp.ts), against the disposable synthetic database and the
 * egress-guarded loopback server. The app's authentication code is unchanged.
 *
 * SCOPE, stated in every receipt: this proves the APP's enforcement (password-only refused, a token without "mfa"
 * refused, direct routes denied before authentication completes, step-up 428 then re-verification, session and
 * credential revocation, recovery through the existing route, role landing pages, students/guardians never routed into
 * MFA). Code checks (invalid, expired, reused) prove the FLOW handles refusals; they do not prove Auth0's own factor
 * behaviour, which needs a real tenant (hosted provisioning, owner item 5, is not authorized). NOT PROVEN either:
 * brute-force throttling and lockout (the test IdP has none; CoS P3-2).
 *
 * SECRETS: TOTP seeds exist only in this process's memory and the IdP's. NO trace, screenshot or video for this file
 * (a trace would capture the enrollment key in its DOM snapshot). Nothing here prints a password, seed or code.
 */
import { test, expect, type Browser, type Page, type APIRequestContext } from "@playwright/test";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { DEMO_WORLD_SCHOOLS, DEMO_WORLD_USERS, demoWorldCredentials, type DemoWorldKey } from "../scripts/e2e/demo-world-contract";
import { hotp, totp, totpCounter } from "./support/test-oidc-idp";
import { assertNoExternalCalls, syntheticDatabase } from "./g4-school-day.support";

const APP = "http://127.0.0.1:3100", IDP = process.env.AUTH0_ISSUER ?? "";
if (process.env.PLAYWRIGHT_BASE_URL !== APP || process.env.PRIVILEGED_MFA_ENFORCEMENT_ENABLED !== "true" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(IDP))
  throw Error("two_step_suite_requires_enforcement_and_loopback_test_idp");
test.describe.configure({ mode: "serial" });
test.use({ video: "off", trace: "off", screenshot: "off" });

type Key = DemoWorldKey | "disposable";
const disposable = JSON.parse(process.env.TEST_IDP_DISPOSABLE ?? "{}") as { id: string; email: string };
const passwords = { ...demoWorldCredentials(process.env), ...JSON.parse(process.env.TEST_IDP_EXTRA_PASSWORDS ?? "{}") } as Record<Key, string>;
const account = (key: Key) => (key === "disposable" ? disposable : DEMO_WORLD_USERS[key]);
const seeds: Partial<Record<Key, string>> = {}, lastCounter: Partial<Record<Key, number>> = {}, lastCode: Partial<Record<Key, string>> = {};
const ENTRY = { admin: { path: "/login?role=admin", button: "Continue with secure administrator sign-in" }, moe: { path: "/moe/login", button: "Continue with secure MOE sign-in" } };
/** ONLY for the diagnostic probe (H 3a0e1125 test 9 403): the headers the earlier APIRequestContext calls set by hand. */
const PROBE_HEADERS = { "content-type": "application/json", origin: APP, "sec-fetch-site": "same-origin" };
type Posted = { status: number; text: string };
/** A same-origin POST made BY THE BROWSER from the user's current same-origin page, as the real UI does: the browser
 *  sets Origin and Sec-Fetch-Site itself; nothing here sets them by hand (CoS 12-16). */
async function browserPost(page: Page, path: string, data: unknown): Promise<Posted> {
  return page.evaluate(async ([p, body]) => {
    const r = await fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body, credentials: "same-origin" });
    return { status: r.status, text: await r.text() };
  }, [path, JSON.stringify(data)] as const);
}
/** Status plus the response body (error text only, no secrets) so a refusal names its cause in the receipt. */
const statusWithBody = (r: Posted) => `${r.status} ${r.text.slice(0, 200)}`;

async function sessionUser(request: APIRequestContext) { return ((await (await request.get("/api/auth/session")).json()) ?? {}).user as Record<string, unknown> | undefined; }
async function freshCode(key: Key) {
  while (totpCounter() <= (lastCounter[key] ?? -1)) await new Promise((r) => setTimeout(r, 500));
  return totp(seeds[key]!);
}
/** From the app's managed sign-in button through the IdP password step; stops at the enrollment or code step. */
async function toFactorStep(page: Page, key: Key, entry: keyof typeof ENTRY) {
  await page.goto(ENTRY[entry].path);
  await page.getByRole("button", { name: ENTRY[entry].button }).click();
  await expect(page).toHaveURL(new RegExp(`^${IDP}/authorize`));
  await page.getByLabel("Email").fill(account(key).email);
  await page.getByLabel("Password").fill(passwords[key]);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: /Set up two-step verification|Two-step verification/ })).toBeVisible();
  const key32 = page.locator("[data-totp-secret]");
  // Read from the ATTRIBUTE: the visible text is generic, so a failure's error-context.md (accessibility snapshot,
  // written even with trace/screenshot off) never contains the key (CoS P2-1).
  if (await key32.count()) seeds[key] = (await key32.getAttribute("data-totp-secret"))!.trim(); // enrollment: memory only
  return (await key32.count()) > 0;
}
async function submitCode(page: Page, code: string) {
  await page.getByLabel("Code").fill(code);
  await page.getByRole("button", { name: "Verify" }).click();
}
async function completeFactor(page: Page, key: Key) {
  const code = await freshCode(key);
  await submitCode(page, code);
  lastCounter[key] = totpCounter(); lastCode[key] = code;
  await expect(page).toHaveURL(new RegExp(`^${APP}/`));
}
async function managedSignIn(page: Page, key: Key, entry: keyof typeof ENTRY) { await toFactorStep(page, key, entry); await completeFactor(page, key); }
async function idpError(page: Page) { return page.locator("[data-idp-error]").getAttribute("data-idp-error"); }
async function control(next: "no-mfa" | "no-auth-time" | "stale-auth-time" | "future-auth-time") {
  const r = await fetch(`${IDP}/test-control`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Bearer ${process.env.TEST_IDP_CONTROL_TOKEN}` }, body: `next=${next}` });
  expect(r.status).toBe(200);
}
async function newPage(browser: Browser) { const ctx = await browser.newContext({ baseURL: APP, recordVideo: undefined }); return ctx.newPage(); }

test("G5: students, the guardian and a teacher sign in by password under enforcement and are never sent to MFA", async ({ page }) => {
  const idpRequests: string[] = [];
  page.on("request", (r) => { if (r.url().startsWith(IDP)) idpRequests.push(new URL(r.url()).pathname); });
  for (const [key, tab, placeholder, landing] of [["student1A", "student", "student@school.lr", /\/(student|dashboard|learn)/], ["guardian1A", "guardian", "guardian@family.lr", /\/guardian/],
    ["teacherA4", "teacher", "teacher@school.lr", /\/teacher/]] as const) {
    await page.goto(`/login?role=${tab}`);
    await page.getByPlaceholder(placeholder, { exact: true }).fill(DEMO_WORLD_USERS[key].email);
    const pw = page.locator("form input[type=password]");
    await pw.fill(passwords[key]);
    await page.locator("form button[type=submit]").click();
    await expect(page, `${key} lands on its portal`).toHaveURL(landing);
    // After the redirect the login form is gone: only clear the field if it still exists (an absent locator would
    // otherwise wait out the whole test timeout; H 92a037d1 receipt-h-1797456958).
    if (await pw.count()) await pw.fill("", { timeout: 2_000 }).catch(() => {});
    expect(await sessionUser(page.request), `${key} has a session`).toMatchObject({ email: DEMO_WORLD_USERS[key].email });
    await expect(page).not.toHaveURL(/\/auth\/step-up/);
    await page.context().clearCookies();
  }
  expect(idpRequests, "no student, guardian or teacher request ever reaches the identity provider").toEqual([]);
});

test("password-only sign-in is refused for every privileged role; the managed pages offer no password form", async ({ page }) => {
  for (const key of ["adminA", "moe", "platform", "districtAdmin"] as const) {
    const csrf = (await (await page.request.get("/api/auth/csrf")).json()).csrfToken as string;
    await page.request.post("/api/auth/callback/credentials", { form: { email: DEMO_WORLD_USERS[key].email, password: passwords[key], csrfToken: csrf, json: "true" }, maxRedirects: 0 });
    expect(await sessionUser(page.request), `${key}: correct password alone gives no session`).toBeUndefined();
  }
  for (const entry of Object.values(ENTRY)) {
    await page.goto(entry.path);
    await expect(page.getByRole("button", { name: entry.button })).toBeVisible();
    expect(await page.locator("input[type=password]").count(), `${entry.path} has no password field under enforcement`).toBe(0);
  }
});

test("school admin A: enrollment; direct routes denied before the factor; invalid and expired codes refused; then /admin", async ({ page }) => {
  expect(await toFactorStep(page, "adminA", "admin"), "first managed sign-in enrols").toBe(true);
  // Password accepted at the IdP, factor not yet given: the app has no session and every privileged route is closed.
  expect(await sessionUser(page.request)).toBeUndefined();
  for (const path of ["/admin", "/platform", "/moe/dashboard"]) expect((await page.request.get(path, { maxRedirects: 0 })).status(), path).not.toBe(200);
  for (const path of ["/api/admin/students", "/api/platform/schools", "/api/moe/dashboard"]) expect([401, 403, 404]).toContain((await page.request.get(path, { maxRedirects: 0 })).status());
  const c = totpCounter(), wrong = ["000000", "111111", "222222"].find((x) => ![c - 1, c, c + 1].some((n) => hotp(seeds.adminA!, n) === x))!;
  await submitCode(page, wrong); expect(await idpError(page)).toBe("invalid");
  await submitCode(page, hotp(seeds.adminA!, c - 4)); expect(await idpError(page)).toBe("expired");
  await completeFactor(page, "adminA");
  await expect(page).toHaveURL(/\/admin/);
  expect(await sessionUser(page.request)).toMatchObject({ email: DEMO_WORLD_USERS.adminA.email, role: "ADMIN" });
  const db = syntheticDatabase();
  try {
    const identity = await db.privilegedIdentity.findUnique({ where: { userId: DEMO_WORLD_USERS.adminA.id } });
    expect(identity).toMatchObject({ provider: "auth0", providerSubject: `test-idp|${DEMO_WORLD_USERS.adminA.id}` });
    expect(identity?.mfaEnrolledAt).toBeTruthy();
    expect(await db.auditLog.count({ where: { userId: DEMO_WORLD_USERS.adminA.id, action: "auth.privileged_mfa.enrolled" } })).toBeGreaterThanOrEqual(1);
  } finally { await db.$disconnect(); }
  await page.context().clearCookies();
});

test("a reused code is refused; a fresh code then signs in (no enrollment the second time)", async ({ page }) => {
  expect(await toFactorStep(page, "adminA", "admin"), "second sign-in asks for a code, not enrollment").toBe(false);
  await submitCode(page, lastCode.adminA!); expect(await idpError(page)).toBe("reused");
  await completeFactor(page, "adminA");
  await expect(page).toHaveURL(/\/admin/);
  await page.context().clearCookies();
});

test("role landing pages after password + factor: MOE, platform admin, school admin B", async ({ page }) => {
  for (const [key, entry, landing, check] of [
    ["moe", "moe", /\/moe\/dashboard/, "/api/moe/dashboard"],
    ["platform", "admin", /\/platform/, "/api/platform/schools"], ["adminB", "admin", /\/admin/, null]] as const) {
    await managedSignIn(page, key, entry);
    await expect(page, `${key} landing`).toHaveURL(landing);
    if (check) expect((await page.request.get(check)).status(), `${key} ${check}`).toBe(200);
    await page.context().clearCookies();
  }
});

test("district admin: password + factor gives a DISTRICT_ADMIN session that lands on the District Portal", async ({ page }) => {
  // KNOWN DEFECT CoS-F-DA1 (pre-existing on main via SEC-14 540575ef; Atlas design ruling pending): lib/appHub.ts lands DISTRICT_ADMIN on /platform, but
  // requireMoePortalUser refuses any non-ADMIN or non-platform-admin, so the page's District Portal branch is
  // unreachable and the user is redirected to /login. Remove test.fail when the authorization fix lands.
  test.fail(true, "KNOWN DEFECT CoS-F-DA1: DISTRICT_ADMIN routed to /platform but SEC-14 guard admits platform admins only");
  await managedSignIn(page, "districtAdmin", "admin");
  expect(await sessionUser(page.request)).toMatchObject({ email: DEMO_WORLD_USERS.districtAdmin.email, role: "DISTRICT_ADMIN" });
  await expect(page).toHaveURL(/\/platform/);
  await expect(page.getByRole("heading", { name: "District Portal" })).toBeVisible();
});

test("a token without the 'mfa' method is refused by the app (MfaRequired), even after a correct password", async ({ page }) => {
  await control("no-mfa");
  await page.goto(ENTRY.moe.path);
  await page.getByRole("button", { name: ENTRY.moe.button }).click();
  await page.getByLabel("Email").fill(DEMO_WORLD_USERS.moe.email);
  await page.getByLabel("Password").fill(passwords.moe);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/login\?error=MfaRequired/);
  expect(await sessionUser(page.request)).toBeUndefined();
});

test("auth_time: a token with password + factor but a missing, stale (10 min) or future (5 min) auth_time is refused (G3)", async ({ page }) => {
  test.setTimeout(300_000); // four sign-ins, each waiting for a fresh 30 s TOTP step
  for (const next of ["no-auth-time", "stale-auth-time", "future-auth-time"] as const) {
    await control(next);
    await toFactorStep(page, "adminB", "admin");
    await completeFactor(page, "adminB"); // the factor itself is valid: only the token's auth_time is wrong
    await expect(page, `${next}: refused by the app`).toHaveURL(/\/login\?error=MfaRequired/);
    expect(await sessionUser(page.request), `${next}: no session`).toBeUndefined();
    await page.context().clearCookies();
  }
  // The control applies to one token only: a normal sign-in right after is accepted (the refusals were the auth_time).
  await managedSignIn(page, "adminB", "admin");
  await expect(page).toHaveURL(/\/admin/);
  expect(await sessionUser(page.request)).toMatchObject({ email: DEMO_WORLD_USERS.adminB.email });
});

test("revocation: the platform admin signs out everywhere and disables a privileged account; its live session dies and it cannot sign in again", async ({ page, browser }) => {
  const db = syntheticDatabase();
  try {
    // A per-run SCHOOL admin (school A): revocation is about revoke + disable, kept apart from the district-admin
    // landing defect CoS-F-DA1, which test 6 alone covers (CoS 12-16, H 08b99b22 receipt-h-1797458585).
    await db.user.create({ data: { id: disposable.id, email: disposable.email, role: "ADMIN", schoolId: DEMO_WORLD_SCHOOLS.A, isPlatformAdmin: false,
      name: "Disposable school admin (demo-world two-step, synthetic)", hashedPwd: await bcrypt.hash(randomBytes(24).toString("base64url"), 10), emailVerified: new Date() } });
  } finally { await db.$disconnect(); }
  const target = await newPage(browser);
  await managedSignIn(target, "disposable", "admin");
  await expect(target).toHaveURL(/\/admin/);
  expect(await sessionUser(target.request)).toMatchObject({ email: disposable.email, role: "ADMIN" });

  await managedSignIn(page, "platform", "admin");
  // DIAGNOSTIC PROBE (recorded, not asserted): the earlier hand-set headers via APIRequestContext with an INVALID body.
  // Route order is same-origin -> platform admin -> enforcement -> step-up -> body validation, so 403 "Cross-origin
  // request refused" = refused by the CSRF check with these headers; 400 "Validation failed" = CSRF and authority
  // passed. Validation fails before any data work: the probe revokes nothing.
  const probe = await page.request.post("/api/platform/security/sessions/revoke", { headers: PROBE_HEADERS, data: {} });
  const probeResult = statusWithBody({ status: probe.status(), text: await probe.text() });
  test.info().annotations.push({ type: "diagnostic-probe (APIRequestContext, hand-set headers, invalid body)", description: probeResult });
  process.stdout.write(`DIAGNOSTIC probe APIRequestContext revoke (invalid body): ${probeResult}\n`);
  const revoked = await browserPost(page, "/api/platform/security/sessions/revoke", { userId: disposable.id, reason: "CREDENTIAL_EXPOSURE", disable: true });
  expect(revoked.status, `browser fetch: ${statusWithBody(revoked)} | probe: ${probeResult}`).toBe(200);
  expect(JSON.parse(revoked.text)).toMatchObject({ revoked: true, disabled: true });

  expect(await sessionUser(target.request), "the revoked session is refused on its next request").toBeUndefined();
  await toFactorStep(target, "disposable", "admin"); await completeFactor(target, "disposable");
  expect(await sessionUser(target.request), "a disabled credential cannot start a session through the managed provider").toBeUndefined();
  await target.context().close();
});

test("step-up: an aged assurance gets 428 with /auth/step-up; re-verification restores the sensitive action", async ({ page }) => {
  test.setTimeout(180_000);
  // Each test has a fresh browser context: sign in again, then let the assurance age past the 60 s step-up window.
  await managedSignIn(page, "platform", "admin"); const platformVerifiedAt = Date.now();
  const body = { userId: disposable.id, reason: "ADMIN_ACTION", disable: true };
  await page.waitForTimeout(Math.max(0, platformVerifiedAt + 61_000 - Date.now())); // PRIVILEGED_STEP_UP_MAX_AGE_SECONDS=60
  const stale = await browserPost(page, "/api/platform/security/sessions/revoke", body);
  expect(stale.status, statusWithBody(stale)).toBe(428);
  expect(JSON.parse(stale.text)).toMatchObject({ code: "PRIVILEGED_STEP_UP_REQUIRED", stepUpUrl: "/auth/step-up" });
  await page.goto("/auth/step-up?callbackUrl=/platform");
  await page.getByRole("button", { name: "Verify with MFA" }).click();
  await page.getByLabel("Email").fill(DEMO_WORLD_USERS.platform.email);
  await page.getByLabel("Password").fill(passwords.platform);
  await page.getByRole("button", { name: "Continue" }).click();
  await completeFactor(page, "platform");
  await expect(page).toHaveURL(/\/platform/);
  const fresh = await browserPost(page, "/api/platform/security/sessions/revoke", body);
  expect(fresh.status, statusWithBody(fresh)).toBe(200);

  // Recovery, inside the fresh step-up window: the MOE official's factor is reset through the existing route.
  const moe = await newPage(page.context().browser()!);
  await managedSignIn(moe, "moe", "moe");
  expect(await sessionUser(moe.request)).toMatchObject({ email: DEMO_WORLD_USERS.moe.email });
  const reset = await browserPost(page, "/api/admin/security/mfa/recovery/reset",
    { targetUserId: DEMO_WORLD_USERS.moe.id, reason: "Synthetic recovery drill: authenticator lost (demo world)" });
  expect(reset.status, statusWithBody(reset)).toBe(200);
  expect(JSON.parse(reset.text)).toMatchObject({ reEnrollmentRequired: true });
  expect(await sessionUser(moe.request), "the recovered account's existing session is revoked").toBeUndefined();
  delete seeds.moe;
  expect(await toFactorStep(moe, "moe", "moe"), "after recovery the official must enrol a new factor").toBe(true);
  await completeFactor(moe, "moe");
  await expect(moe).toHaveURL(/\/moe\/dashboard/);
  const db = syntheticDatabase();
  try {
    for (const action of ["auth.privileged_mfa.recovery_reset_requested", "auth.privileged_mfa.recovery_reset_completed"])
      expect(await db.auditLog.count({ where: { userId: DEMO_WORLD_USERS.platform.id, action } }), action).toBeGreaterThanOrEqual(1);
  } finally { await db.$disconnect(); }
  await moe.context().close();
});

test("no external calls (the identity provider is loopback)", async () => { assertNoExternalCalls(); });
