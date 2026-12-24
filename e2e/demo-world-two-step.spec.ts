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

// The configured app origin of this run (run-demo-world.ts: http://localhost:3100, CoS 12-22 option A).
const APP = "http://localhost:3100", IDP = process.env.AUTH0_ISSUER ?? "";
if (process.env.PLAYWRIGHT_BASE_URL !== APP || process.env.PRIVILEGED_MFA_ENFORCEMENT_ENABLED !== "true" || !/^http:\/\/localhost:\d+$/.test(IDP))
  throw Error("two_step_suite_requires_enforcement_and_loopback_test_idp");
test.describe.configure({ mode: "serial" });
test.use({ video: "off", trace: "off", screenshot: "off" });

type Key = DemoWorldKey | "disposable";
const disposable = JSON.parse(process.env.TEST_IDP_DISPOSABLE ?? "{}") as { id: string; email: string };
const passwords = { ...demoWorldCredentials(process.env), ...JSON.parse(process.env.TEST_IDP_EXTRA_PASSWORDS ?? "{}") } as Record<Key, string>;
const account = (key: Key) => (key === "disposable" ? disposable : DEMO_WORLD_USERS[key]);
const seeds: Partial<Record<Key, string>> = {}, lastCounter: Partial<Record<Key, number>> = {}, lastCode: Partial<Record<Key, string>> = {};
const ENTRY = { admin: { path: "/login?role=admin", button: "Continue with secure administrator sign-in" }, moe: { path: "/moe/login", button: "Continue with secure MOE sign-in" } };
const PRIVILEGED_PAGES = ["/admin", "/platform", "/moe/dashboard"] as const;
const PRIVILEGED_APIS = ["/api/admin/students", "/api/platform/schools", "/api/moe/dashboard"] as const;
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
/** Status plus a SANITIZED refusal class (Atlas 12-17: never response bodies in evidence). Known refusal messages map to
 *  codes; anything else is OTHER. The raw text is never printed or attached. */
type Refusal = "CSRF_REFUSED" | "FORBIDDEN" | "VALIDATION" | "STEP_UP_REQUIRED" | "UNAUTHORIZED" | "NONE" | "OTHER";
function classify(r: Posted): Refusal {
  if (r.status >= 200 && r.status < 300) return "NONE";
  let body: { error?: unknown; code?: unknown } = {};
  try { body = JSON.parse(r.text); } catch { return "OTHER"; }
  if (body.code === "PRIVILEGED_STEP_UP_REQUIRED") return "STEP_UP_REQUIRED";
  if (body.error === "Cross-origin request refused") return "CSRF_REFUSED";
  if (body.error === "Validation failed") return "VALIDATION";
  if (typeof body.error === "string" && /^Forbidden/.test(body.error)) return "FORBIDDEN";
  if (body.error === "Unauthorized") return "UNAUTHORIZED";
  return "OTHER";
}
const statusWithBody = (r: Posted) => `${r.status} ${classify(r)}`;
const fromApi = async (r: { status(): number; text(): Promise<string> }): Promise<Posted> => ({ status: r.status(), text: await r.text() });
/** Redirect-origin trace (Atlas 12-17): every 3xx seen by a test page, classified by where its Location points. Recorded
 *  as counts only (no URLs, no query strings): app origin / test IdP origin / OTHER (e.g. a "localhost" rewrite). */
const redirectOrigins = { app: 0, idp: 0, other: 0 };
/** Count one redirect destination (diagnostic counts only, never URLs). */
function countRedirect(destination: string) {
  const origin = new URL(destination).origin;
  if (origin === APP) redirectOrigins.app++; else if (origin === IDP) redirectOrigins.idp++; else redirectOrigins.other++;
}
function traceRedirects(page: Page) {
  // Every request that a redirect produced (Playwright's redirectedFrom chain) is a redirect hop; its own URL is the
  // redirect's destination. ("response" events do not reliably report 3xx hops: the 8714e016 run counted 0.)
  page.on("request", (r) => {
    if (r.redirectedFrom()) countRedirect(r.url());
  });
}
test.beforeEach(async ({ page }) => { traceRedirects(page); });
// (Atlas 12-17) The egress check and the redirect-origin record run even when an earlier serial test fails.
test.afterAll(async () => {
  process.stdout.write(`DIAGNOSTIC probe redirect origins: app=${redirectOrigins.app} idp=${redirectOrigins.idp} other=${redirectOrigins.other}\n`);
  assertNoExternalCalls();
});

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
async function newPage(browser: Browser) { const ctx = await browser.newContext({ baseURL: APP, recordVideo: undefined }); const p = await ctx.newPage(); traceRedirects(p); return p; }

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
  // A denial must be a REAL denial (Atlas 12-17): pages redirect to /login on the app origin, APIs answer 401/403. A 5xx or
  // an unrelated 404 does not count. Each route is paired with an authorized control (200 once the right user has
  // completed the factor): /admin + /api/admin/students below, /platform, /moe/dashboard and their APIs in the landing test.
  for (const path of PRIVILEGED_PAGES) {
    const r = await page.request.get(path, { maxRedirects: 0 });
    expect([302, 303, 307, 308], `${path} before the factor`).toContain(r.status());
    const loc = new URL(r.headers()["location"] ?? "", APP);
    countRedirect(loc.toString()); // a maxRedirects:0 hop is not seen by the page tracer (CoS 12-17)
    // Each portal's own sign-in page: MOE routes use /moe/login, every other privileged page /login (CoS 12-17).
    // The Location ORIGIN is checked by the separate, non-blocking last test (known defect, CoS 1c331d16).
    expect(loc.pathname, `${path} redirects to its login page`).toBe(path.startsWith("/moe/") ? "/moe/login" : "/login");
  }
  for (const path of PRIVILEGED_APIS) expect([401, 403], `${path} before the factor`).toContain((await page.request.get(path, { maxRedirects: 0 })).status());
  const c = totpCounter(), wrong = ["000000", "111111", "222222"].find((x) => ![c - 1, c, c + 1].some((n) => hotp(seeds.adminA!, n) === x))!;
  await submitCode(page, wrong); expect(await idpError(page)).toBe("invalid");
  await submitCode(page, hotp(seeds.adminA!, c - 4)); expect(await idpError(page)).toBe("expired");
  await completeFactor(page, "adminA");
  await expect(page).toHaveURL(/\/admin/);
  expect(await sessionUser(page.request)).toMatchObject({ email: DEMO_WORLD_USERS.adminA.email, role: "ADMIN" });
  for (const path of ["/admin", "/api/admin/students"]) expect((await page.request.get(path, { maxRedirects: 0 })).status(), `authorized control ${path}`).toBe(200);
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
    if (check) expect((await page.request.get(check)).status(), `authorized control ${key} ${check}`).toBe(200);
    const home = { moe: "/moe/dashboard", platform: "/platform", adminB: "/admin" }[key];
    expect((await page.request.get(home, { maxRedirects: 0 })).status(), `authorized control ${key} ${home}`).toBe(200);
    await page.context().clearCookies();
  }
});

/** District admin sign-in up to the app's callback, WITHOUT asserting where the landing ends (CoS-F-DA1). */
async function districtSignIn(page: Page) {
  await toFactorStep(page, "districtAdmin", "admin");
  const code = await freshCode("districtAdmin");
  await submitCode(page, code);
  lastCounter.districtAdmin = totpCounter(); lastCode.districtAdmin = code;
  await page.waitForURL((u) => !u.toString().startsWith(IDP));
}

test("district admin: password + factor establishes a DISTRICT_ADMIN session", async ({ page }) => {
  await districtSignIn(page);
  expect(await sessionUser(page.request), "the app accepted password + factor for the district admin")
    .toMatchObject({ email: DEMO_WORLD_USERS.districtAdmin.email, role: "DISTRICT_ADMIN" });
  await page.context().clearCookies();
});

test("district admin is routed to /district; with ENABLE_DISTRICT_INTELLIGENCE off (Atlas hold) the portal is a 404", async ({ page }) => {
  // CoS-F-DA1 is composed (80cd97a0 via 99d8868a): /app routes DISTRICT_ADMIN to /district behind requireDistrictPortalUser.
  // Atlas 12-20 keeps the district flag OFF pending review, and the demo seed grants no DistrictAdminAssignment, so the
  // honest assertion is the routing plus the flag-off refusal (404 before any read), never portal content. The positive
  // portal journey (flag on + governed assignment) is a separate, later review item: NOT proven here.
  await districtSignIn(page);
  await expect(page).toHaveURL(new RegExp(`^${APP}/district`));
  const r = await page.request.get("/district", { maxRedirects: 0 });
  expect(r.status(), "flag off: the portal does not exist").toBe(404);
  await expect(page.getByTestId("district-portal")).toHaveCount(0);
  // Control: the session is still the district admin (so the 404 is the flag, not a lost session or a crash).
  expect(await sessionUser(page.request)).toMatchObject({ role: "DISTRICT_ADMIN" });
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

test("same-origin protection: fresh platform admin; invalid-body controls reach validation; a foreign origin is refused", async ({ page }) => {
  const revoke = "/api/platform/security/sessions/revoke";
  const target = DEMO_WORLD_USERS.adminB.id;
  const revocations = async () => { const db = syntheticDatabase(); try {
    return await db.auditLog.count({ where: { resourceId: target, action: { in: ["auth.sessions.revoked_all", "auth.account.disabled"] } } });
  } finally { await db.$disconnect(); } };
  await managedSignIn(page, "platform", "admin"); // password + factor just now = a FRESH assurance (no 428)
  const before = await revocations();
  // Route order: same-origin -> platform admin -> enforcement -> step-up -> body validation. With a fresh eligible actor
  // an INVALID body must stop at validation (400): proof that same-origin, authority and step-up all passed. Validation
  // fails before any data work, so neither control revokes anything.
  const apiControl = await fromApi(await page.request.post(revoke, { headers: PROBE_HEADERS, data: {} }));
  const browserControl = await browserPost(page, revoke, {});
  process.stdout.write(`DIAGNOSTIC probe invalid-body controls: api=${statusWithBody(apiControl)} browser=${statusWithBody(browserControl)}\n`);
  test.info().annotations.push({ type: "same-origin controls", description: `api=${statusWithBody(apiControl)} browser=${statusWithBody(browserControl)}` });
  expect.soft(classify(browserControl), "browser same-origin POST, invalid body -> validation").toBe("VALIDATION");
  expect.soft(classify(apiControl), "APIRequestContext own-origin POST, invalid body -> validation").toBe("VALIDATION");
  // NEGATIVE case, the only place an Origin is set by hand: a foreign origin with the admin's own cookie must be refused
  // by the CSRF check (403 CSRF_REFUSED) and revoke nothing.
  const foreignApi = await fromApi(await page.request.post(revoke, { headers: { "content-type": "application/json", origin: "http://evil.invalid", "sec-fetch-site": "cross-site" },
    data: { userId: target, reason: "ADMIN_ACTION" } }));
  expect(foreignApi.status, `foreign Origin: ${statusWithBody(foreignApi)}`).toBe(403);
  expect(classify(foreignApi)).toBe("CSRF_REFUSED");
  // And from a real page of ANOTHER origin (the loopback IdP, localhost:3199: same site as the app, different port), which is what an
  // attacker page can send: a no-cors form-style POST; the browser attaches the cookie and sets Origin itself. The
  // response is opaque, so the proof is the outcome. (If the cookie were not sent, nothing would be revoked either: this
  // case shows the outcome, the evil.invalid case above shows the CSRF classification.)
  const foreign = await page.context().newPage();
  await foreign.goto(`${IDP}/.well-known/openid-configuration`);
  await foreign.evaluate(async ([url, body]) => {
    await fetch(url, { method: "POST", mode: "no-cors", credentials: "include", body }).catch(() => undefined);
  }, [`${APP}${revoke}`, JSON.stringify({ userId: target, reason: "ADMIN_ACTION" })] as const);
  await foreign.close();
  expect(await revocations(), "no cross-origin attempt revoked the target").toBe(before);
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
  const revoked = await browserPost(page, "/api/platform/security/sessions/revoke", { userId: disposable.id, reason: "CREDENTIAL_EXPOSURE", disable: true });
  expect(revoked.status, `browser fetch: ${statusWithBody(revoked)}`).toBe(200);
  expect(JSON.parse(revoked.text)).toMatchObject({ revoked: true, disabled: true });

  expect(await sessionUser(target.request), "the revoked session is refused on its next request").toBeUndefined();
  await toFactorStep(target, "disposable", "admin"); await completeFactor(target, "disposable");
  expect(await sessionUser(target.request), "a disabled credential cannot start a session through the managed provider").toBeUndefined();
  await target.context().close();
});

test("step-up: an aged assurance gets 428; re-verification returns to the originating page and the action is repeated explicitly", async ({ page }) => {
  test.setTimeout(180_000);
  // Each test has a fresh browser context: sign in again, then let the assurance age past the 60 s step-up window.
  await managedSignIn(page, "platform", "admin"); const platformVerifiedAt = Date.now();
  const body = { userId: disposable.id, reason: "ADMIN_ACTION", disable: true };
  await page.waitForTimeout(Math.max(0, platformVerifiedAt + 61_000 - Date.now())); // PRIVILEGED_STEP_UP_MAX_AGE_SECONDS=60
  const origin = new URL(page.url());
  const originatingPage = `${origin.pathname}${origin.search}`;
  const stale = await browserPost(page, "/api/platform/security/sessions/revoke", body);
  expect(stale.status, statusWithBody(stale)).toBe(428);
  // Atlas 12-21: the return destination is the ORIGINATING trusted page (from the same-origin Referer), never the POST-only
  // API path. The middleware guard answers first (run 50888974410, spec:339).
  const staleBody = JSON.parse(stale.text) as { code: string; stepUpUrl: string };
  expect(staleBody.code).toBe("PRIVILEGED_STEP_UP_REQUIRED");
  expect(staleBody.stepUpUrl, "step-up returns to the page that made the request").toBe(`/auth/step-up?callbackUrl=${encodeURIComponent(originatingPage)}`);
  expect(decodeURIComponent(staleBody.stepUpUrl), "never to an API endpoint").not.toContain("/api/");
  // Fetch callers are offered re-verification by the app-wide prompt (the refused request is not retried).
  await expect(page.locator("[data-step-up-required] a[data-step-up-link]"), "fetch 428 offers step-up").toHaveAttribute("href", staleBody.stepUpUrl);
  // Document navigation (CoS 12-22): a plain link to a gated export goes to step-up via 303, never to raw 428 JSON. The
  // export page renders its national links only when export flags are on, so the same kind of plain <a> is added here.
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "/api/admin/governance/exports/student-performance?scope=national&format=csv"; a.id = "ll-e2e-gated-export"; a.textContent = "gated export";
    document.body.append(a);
  });
  await page.locator("#ll-e2e-gated-export").click();
  await expect.poll(() => { const u = new URL(page.url()); return `${u.pathname}${u.search}`; }, { message: "a gated export link lands on step-up for this page" }).toBe(staleBody.stepUpUrl);
  await page.goto(staleBody.stepUpUrl);
  await page.getByRole("button", { name: "Verify with MFA" }).click();
  await page.getByLabel("Email").fill(DEMO_WORLD_USERS.platform.email);
  await page.getByLabel("Password").fill(passwords.platform);
  await page.getByRole("button", { name: "Continue" }).click();
  await completeFactor(page, "platform");
  // Path and query only: the host is asserted separately by the redirect-origin test (spec "pre-factor redirects").
  await expect.poll(() => { const u = new URL(page.url()); return `${u.pathname}${u.search}`; }, { message: "re-verification lands back on the originating page" }).toBe(originatingPage);
  // The sensitive action is never replayed automatically: the admin repeats it explicitly.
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

// LAST, so a failure can never halt the serial chain above (receipt-h-1797529241). CoS 1c331d16 is composed here
// (via c811bc28 on 99d8868a), so the KNOWN DEFECT marker is removed: this is now a hard requirement.
test("pre-factor redirects use the configured app origin (CoS 1c331d16 composed)", async ({ page }) => {
  const seen = { app: 0, other: 0 };
  const shape: string[] = [];
  for (const path of PRIVILEGED_PAGES) {
    const r = await page.request.get(path, { maxRedirects: 0 });
    const raw = r.headers()["location"] ?? "";
    const target = new URL(raw, APP);
    const origin = target.origin;
    if (origin === APP) seen.app++; else seen.other++;
    // Diagnostic only (the assertion below is unchanged): status, whether Location was absolute, and the target
    // origin when it is a loopback host (synthetic CI values); any other host is reported only as "non-loopback".
    const loopback = ["127.0.0.1", "localhost", "[::1]", "0.0.0.0"].includes(target.hostname);
    shape.push(`${path} ${r.status()} ${/^[a-z]+:/i.test(raw) ? "absolute" : raw ? "relative" : "none"} ${loopback ? origin : "non-loopback"}`);
  }
  process.stdout.write(`DIAGNOSTIC probe pre-factor redirect shape: ${shape.join(" | ")}\n`);
  test.info().annotations.push({ type: "pre-factor redirect origins (counts only)", description: `app=${seen.app} other=${seen.other}` });
  process.stdout.write(`DIAGNOSTIC probe pre-factor redirect origins: app=${seen.app} other=${seen.other}\n`);
  expect(seen, "every pre-factor redirect stays on the configured app origin").toEqual({ app: PRIVILEGED_PAGES.length, other: 0 });
});
