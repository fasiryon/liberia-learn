/**
 * Two-school demo world in the browser (owner 2026-12-15, deliverable H; navigation approval of the same day).
 * Run ONLY by scripts/e2e/run-demo-world.ts against the disposable synthetic database and loopback server
 * (start-school-day.cjs, egress-guarded). Dates and A/B day types are the SERVER's (UTC, = Liberia), computed with
 * the same resolver the server uses; nothing sets a browser clock. Functional-platform milestone only: G9 and
 * G4 STEM & Career blocks are expected to be honest gaps, never substituted content.
 */
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { resolveRotationDay } from "../lib/curriculum/v4/rotation";
import { advanceSecurityStamp } from "../lib/auth/sessionRevocation";
import {
  DEMO_WORLD_CLASSES, DEMO_WORLD_CONTROL_STUDENTS, DEMO_WORLD_PERSONAS, DEMO_WORLD_ROTATION_ANCHOR, DEMO_WORLD_SCHOOLS, DEMO_WORLD_USERS,
  demoWorldCredentials, type DemoWorldKey, type Persona,
} from "../scripts/e2e/demo-world-contract";
import { rotationFor } from "../scripts/e2e/demo-world-timetable";
import { LEARNING_PREVIEW_POLICY_KEY } from "../lib/curriculum/v4/learningPreview";
import { seedDemoWorld } from "../scripts/e2e/seed-demo-world";
import { academicSnapshot, assertNoExternalCalls, syntheticDatabase } from "./g4-school-day.support";

if (process.env.PLAYWRIGHT_BASE_URL !== "http://127.0.0.1:3100" || process.env.V4_LEARNING_PREVIEW_ENABLED !== "1")
  throw Error("demo_world_requires_loopback_server_with_preview_enabled");
test.describe.configure({ mode: "serial" });

const passwords = () => demoWorldCredentials(process.env);
const today = () => new Date().toISOString().slice(0, 10);
const expectedDayType = (p: Persona) => resolveRotationDay(rotationFor("x", [DEMO_WORLD_CLASSES[p.classKey]], p.grade, DEMO_WORLD_ROTATION_ANCHOR), today());
const PORTAL: Record<string, { tab: string; placeholder: string }> = {
  STUDENT: { tab: "student", placeholder: "student@school.lr" }, TEACHER: { tab: "teacher", placeholder: "teacher@school.lr" },
  ADMIN: { tab: "admin", placeholder: "admin@school.lr" }, GUARDIAN: { tab: "guardian", placeholder: "guardian@family.lr" },
};

/** The normal credentials flow through the real login page; the password field is cleared before any snapshot. */
async function signIn(page: Page, key: DemoWorldKey, role: keyof typeof PORTAL | "MOE_OFFICIAL") {
  const { email } = DEMO_WORLD_USERS[key];
  let identifier, password;
  if (role === "MOE_OFFICIAL") {
    await page.goto("/moe/login");
    identifier = page.getByPlaceholder("official@moe.gov.lr", { exact: true }); password = page.getByPlaceholder("Password", { exact: true });
  } else {
    await page.goto(`/login?role=${PORTAL[role].tab}`);
    identifier = page.getByPlaceholder(PORTAL[role].placeholder, { exact: true }); password = page.locator("form input[type=password]");
  }
  await expect(identifier).toBeVisible(); await identifier.fill(email);
  try {
    await password.fill(passwords()[key]);
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/callback/credentials" && r.request().method() === "POST");
    await page.locator("form button[type=submit]").click();
    expect((await response).ok(), `credentials sign-in for ${key}`).toBe(true);
    await expect(page).not.toHaveURL(/\/(moe\/)?login(?:\?|$)/);
  } finally { if (await password.count()) await password.fill("").catch(() => {}); }
}
async function status(request: APIRequestContext, path: string) { return (await request.get(path, { maxRedirects: 0 })).status(); }
async function signOut(page: Page) { await page.context().clearCookies(); }

let before: unknown;
test("fixture: two schools, five students, per-school timetables and policies, seeded idempotently", async () => {
  const db = syntheticDatabase();
  try {
    before = await academicSnapshot(db);
    for (const [school, schoolId] of Object.entries(DEMO_WORLD_SCHOOLS)) {
      // G4: 5 weekdays x 4 blocks (weekday-fixed); G9: 5 weekdays x (4 A + 4 B) (continuous rotation).
      expect(await db.timetable.count({ where: { schoolId } }), `school ${school} timetable rows`).toBe(20 + 40);
      const policies = await db.policyConfig.findMany({ where: { schoolId, policyKey: LEARNING_PREVIEW_POLICY_KEY, isActive: true }, select: { config: true } });
      expect(policies, `school ${school}: exactly one active preview policy`).toHaveLength(1);
      const cfg = policies[0].config as { studentUserIds: string[]; schoolId: string };
      expect(cfg.schoolId).toBe(schoolId);
      // Tenant-scoped admission: this school's personas only; the control student is never admitted.
      expect([...cfg.studentUserIds].sort()).toEqual(DEMO_WORLD_PERSONAS.filter((p) => p.school === school).map((p) => DEMO_WORLD_USERS[p.key].id).sort());
    }
    const users = await db.user.findMany({ where: { id: { in: Object.values(DEMO_WORLD_USERS).map((u) => u.id) } }, select: { id: true } });
    expect(users).toHaveLength(Object.keys(DEMO_WORLD_USERS).length);
    expect(await db.enrollment.count({ where: { classId: { in: Object.values(DEMO_WORLD_CLASSES) } } })).toBe(DEMO_WORLD_PERSONAS.length + DEMO_WORLD_CONTROL_STUDENTS.length);
  } finally { await db.$disconnect(); }
});

for (const persona of DEMO_WORLD_PERSONAS) {
  test(`student ${persona.personaId} (school ${persona.school}, G${persona.grade}): Today -> School Day -> lessons or honest gaps -> back`, async ({ page }) => {
    await signIn(page, persona.key, "STUDENT");
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/student\/today$/);
    const entry = page.locator("a[data-school-day-entry]");
    await expect(entry).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/\/learn\/day$/);
    const expected = expectedDayType(persona);
    if (expected === "NONE") {
      await expect(page.locator("[data-day-empty]")).toBeVisible();
    } else {
      // A/B: the label is the server resolver's day type for this class today (G4 weekday-fixed, G9 continuous).
      await expect(page.locator("[data-day-type]")).toHaveAttribute("data-day-type", expected);
      const bindings = page.locator("nav[aria-label=\"Today's schedule\"] [data-binding]");
      await expect(bindings).toHaveCount(4);
      const kinds = await bindings.evaluateAll((els) => els.map((e) => e.getAttribute("data-binding")));
      if (persona.grade === 9) expect(kinds.every((k) => k === "GAP"), "G9: no admitted content, every block an honest gap").toBe(true);
      else {
        // G4 Day A has STEM & Career Discovery (no admitted package) as its fourth block; Day B is fully admitted.
        expect(kinds).toEqual(expected === "A" ? ["LESSON", "LESSON", "LESSON", "GAP"] : ["LESSON", "LESSON", "LESSON", "LESSON"]);
        await bindings.first().click();
        const lesson = page.locator("[data-day-lesson]");
        await expect(lesson).toBeVisible();
        const selection = await lesson.getAttribute("data-day-lesson");
        const open = page.locator("a[data-day-open]");
        if (await open.count()) {
          await open.click();
          await expect(page).toHaveURL(new RegExp(`/learn/preview/${encodeURIComponent(selection!).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
          await expect(page.locator("[data-lesson-player-v2], [data-preview-refusal]").first()).toBeAttached({ timeout: 20_000 });
          await page.goBack();
        }
      }
    }
    await page.locator("a[data-day-home]").first().click();
    await expect(page).toHaveURL(/\/student\/today$/);
    // Protected authority: a student can never call teacher/admin/MOE/platform data routes.
    for (const path of [`/api/teacher/students/${persona.studentId}`, `/api/admin/students/${persona.studentId}`, "/api/moe/dashboard", "/api/platform/schools"])
      expect([401, 403, 404], `${persona.personaId} ${path}`).toContain(await status(page.request, path));
    await signOut(page);
  });
}

test.describe("mobile", () => {
  test.use({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });
  test("student 1A: the School Day entry and day page work on a phone-sized screen", async ({ page }) => {
    await signIn(page, "student1A", "STUDENT");
    await page.goto("/student/today");
    const entry = page.locator("a[data-school-day-entry]");
    await expect(entry).toBeVisible();
    await entry.tap();
    await expect(page).toHaveURL(/\/learn\/day$/);
    await expect(page.locator("[data-school-day], [data-day-empty]").first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "no horizontal scrolling on the day page").toBeLessThanOrEqual(1);
    await signOut(page);
  });
});

test("ineligible enrolled student: no School Day entry and the route stays refused", async ({ page }) => {
  await signIn(page, "controlAX", "STUDENT");
  await page.goto("/student/today");
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator("a[data-school-day-entry]")).toHaveCount(0);
  expect((await page.goto("/learn/day"))?.status()).toBe(404);
  await signOut(page);
});

test("anonymous: no School Day, no Today", async ({ page }) => {
  const day = await page.goto("/learn/day");
  expect(day?.status() === 404 || /\/login/.test(page.url()), "anonymous /learn/day is refused").toBe(true);
  await expect(page.locator("[data-school-day]")).toHaveCount(0);
  await page.goto("/student/today");
  await expect(page).toHaveURL(/\/login/);
});

test("teachers: own class only; other teacher's class and the other school denied", async ({ page }) => {
  const S = Object.fromEntries(DEMO_WORLD_PERSONAS.map((p) => [p.personaId, p.studentId]));
  await signIn(page, "teacherA4", "TEACHER");
  await expect(page).toHaveURL(/\/teacher/);
  expect(await status(page.request, `/api/teacher/students/${S["1A"]}`)).toBe(200);
  expect([403, 404]).toContain(await status(page.request, `/api/teacher/students/${S["1B"]}`));
  expect([403, 404]).toContain(await status(page.request, `/api/teacher/students/${S["2A"]}`));
  await signOut(page);
  await signIn(page, "teacherB9", "TEACHER");
  expect(await status(page.request, `/api/teacher/students/${S["2B"]}`)).toBe(200);
  expect([403, 404]).toContain(await status(page.request, `/api/teacher/students/${S["1B"]}`));
  await signOut(page);
});

test("school admins: own school's students only", async ({ page }) => {
  const S = Object.fromEntries(DEMO_WORLD_PERSONAS.map((p) => [p.personaId, p.studentId]));
  await signIn(page, "adminA", "ADMIN");
  await expect(page).toHaveURL(/\/admin/);
  expect(await status(page.request, `/api/admin/students/${S["1A"]}`)).toBe(200);
  expect(await status(page.request, `/api/admin/students/${S["2A"]}`)).toBe(404);
  expect([401, 403]).toContain(await status(page.request, "/api/platform/schools"));
  await signOut(page);
  await signIn(page, "adminB", "ADMIN");
  expect(await status(page.request, `/api/admin/students/${S["2B"]}`)).toBe(200);
  expect(await status(page.request, `/api/admin/students/${S["1B"]}`)).toBe(404);
  await signOut(page);
});

test("guardian: the linked child only", async ({ page }) => {
  const S = Object.fromEntries(DEMO_WORLD_PERSONAS.map((p) => [p.personaId, p.studentId]));
  await signIn(page, "guardian1A", "GUARDIAN");
  await expect(page).toHaveURL(/\/guardian/);
  expect(await status(page.request, `/api/guardian/student/${S["1A"]}`)).toBe(200);
  for (const other of ["1B", "2A", "2B"]) expect([403, 404], other).toContain(await status(page.request, `/api/guardian/student/${S[other]}`));
  await signOut(page);
});

test("MOE official: national dashboard through the normal login; no school-admin data", async ({ page }) => {
  await signIn(page, "moe", "MOE_OFFICIAL");
  await expect(page).toHaveURL(/\/moe\/dashboard/);
  expect(await status(page.request, "/api/moe/dashboard")).toBe(200);
  expect([400, 403, 404]).toContain(await status(page.request, `/api/admin/students/${DEMO_WORLD_PERSONAS[0].studentId}`));
  await signOut(page);
});

test("platform admin: lands on /platform and sees both schools", async ({ page }) => {
  await signIn(page, "platform", "ADMIN");
  await expect(page).toHaveURL(/\/platform/);
  const response = await page.request.get("/api/platform/schools");
  expect(response.status()).toBe(200);
  const body = JSON.stringify(await response.json());
  for (const id of Object.values(DEMO_WORLD_SCHOOLS)) expect(body).toContain(id);
  await signOut(page);
});

test("revoked stays revoked: a disabled account is not restored by reseeding and cannot sign in", async ({ page }) => {
  const db = syntheticDatabase();
  const id = DEMO_WORLD_USERS.controlAX.id;
  try {
    await db.$transaction(async (tx) => { await tx.user.update({ where: { id }, data: { hashedPwd: "!disabled" } }); await advanceSecurityStamp(tx, id); });
    await seedDemoWorld(db as unknown as PrismaClient);
    expect((await db.user.findUnique({ where: { id }, select: { hashedPwd: true } }))?.hashedPwd).toBe("!disabled");
  } finally { await db.$disconnect(); }
  await page.goto("/login?role=student");
  await page.getByPlaceholder("student@school.lr", { exact: true }).fill(DEMO_WORLD_USERS.controlAX.email);
  const password = page.locator("form input[type=password]");
  try {
    await password.fill(passwords().controlAX);
    const response = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/auth/callback/credentials");
    await page.locator("form button[type=submit]").click();
    await response;
    await expect(page).toHaveURL(/\/login/);
  } finally { if (await password.count()) await password.fill("").catch(() => {}); }
  expect((await (await page.request.get("/api/auth/session")).json())?.user).toBeUndefined();
});

test("no official academic records changed and no external calls", async () => {
  const db = syntheticDatabase();
  try { expect(await academicSnapshot(db)).toEqual(before); } finally { await db.$disconnect(); }
  assertNoExternalCalls();
});
