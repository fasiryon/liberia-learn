/**
 * Two-school demo world in the browser (owner 2026-12-15, deliverable H; navigation approval of the same day).
 * Run ONLY by scripts/e2e/run-demo-world.ts against the disposable synthetic database and loopback server
 * (start-school-day.cjs, egress-guarded). Dates and A/B day types are the SERVER's (UTC, = Liberia), computed with
 * the same resolver the server uses; nothing sets a browser clock. Functional-platform milestone only: G9 and
 * G4 STEM & Career blocks are expected to be honest gaps, never substituted content.
 */
import { BLOCK_CONTENT_GAP_NOTE } from "@/lib/timetable/blockContentNote";
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { advanceSecurityStamp } from "../lib/auth/sessionRevocation";
import {
  DEMO_WORLD_CLASSES, DEMO_WORLD_CONTROL_STUDENTS, DEMO_WORLD_PERSONAS, DEMO_WORLD_SCHOOLS, DEMO_WORLD_USERS,
  demoWorldCredentials, scheduleModelOf, type DemoWorldKey, type Persona,
} from "../scripts/e2e/demo-world-contract";
import { PERIOD_MINUTES } from "../scripts/e2e/demo-world-timetable";
import { LEARNING_PREVIEW_POLICY_KEY } from "../lib/curriculum/v4/learningPreview";
import { seedDemoWorld } from "../scripts/e2e/seed-demo-world";
import { academicSnapshot, assertNoExternalCalls, syntheticDatabase } from "./g4-school-day.support";

if (!["http://127.0.0.1:3100", "http://localhost:3100"].includes(process.env.PLAYWRIGHT_BASE_URL ?? "") || process.env.V4_LEARNING_PREVIEW_ENABLED !== "1")
  throw Error("demo_world_requires_loopback_server_with_preview_enabled");
test.describe.configure({ mode: "serial" });

const passwords = () => demoWorldCredentials(process.env);
const today = () => new Date().toISOString().slice(0, 10);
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
/** Read audits that legitimately appear during this suite. EXACT names only: a broad suffix rule (e.g. _VIEW$) would let a
 *  future write action named *_VIEW slip past the "no official academic records changed" check (CoS ruling 12-16). */
const READ_AUDITS = ["MOE_PLACEMENT_ANALYTICS_VIEW"] as const;
test("fixture: two schools, five students, per-school timetables and policies, seeded idempotently", async () => {
  const db = syntheticDatabase();
  try {
    before = await academicSnapshot(db, READ_AUDITS);
    for (const [school, schoolId] of Object.entries(DEMO_WORLD_SCHOOLS)) {
      // G4: 5 weekdays x 4 blocks (weekday-fixed); G9: 5 weekdays x (4 A + 4 B) (continuous rotation).
      // A (TRADITIONAL_45): 2 classes x 5 days x 8 periods. B (BLOCK_90): G4 5 x 4 (weekday-fixed) + G9 5 x 8 (A and B).
      expect(await db.timetable.count({ where: { schoolId } }), `school ${school} timetable rows`).toBe(school === "A" ? 80 : 20 + 40);
      const durations = await db.timetable.findMany({ where: { schoolId }, select: { startTime: true, endTime: true } });
      const mins = (t: string | null) => Number(t!.slice(0, 2)) * 60 + Number(t!.slice(3));
      expect(new Set(durations.map((d) => mins(d.endTime) - mins(d.startTime)))).toEqual(new Set([PERIOD_MINUTES[scheduleModelOf(school as "A" | "B")]]));
      const policies = await db.policyConfig.findMany({ where: { schoolId, policyKey: LEARNING_PREVIEW_POLICY_KEY, isActive: true }, select: { config: true } });
      const rotationCfg = await db.policyConfig.count({ where: { schoolId, policyKey: "SCHOOL_TIMETABLE_ROTATION", isActive: true } });
      expect(rotationCfg, `school ${school}: exactly one authoritative scheduling configuration`).toBe(1);
      if (school === "B") { expect(policies, "School B: no admitted 90-minute content, so no preview policy").toHaveLength(0); continue; }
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

const TEACHER_OF = { A4: "teacherA4", A9: "teacherA9", B4: "teacherB4", B9: "teacherB9" } as const;
const isWeekday = () => ![0, 6].includes(new Date().getUTCDay());
type Period = { id: string; classId: string; periodLabel: string; startTime: string | null; endTime: string | null };

for (const persona of DEMO_WORLD_PERSONAS) {
  const model = scheduleModelOf(persona.school);
  test(`student ${persona.personaId} (school ${persona.school}, G${persona.grade}, ${model}): Today, timetable, School Day or honest state`, async ({ page }) => {
    await signIn(page, persona.key, "STUDENT");
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/student\/today$/);
    // The student's own timetable today, from the normal timetable service (school + own enrolment).
    const own = (await (await page.request.get("/api/student/timetable/today")).json()).timetable as { periods?: Period[] } | null;
    const periods = own?.periods ?? [];
    if (isWeekday()) {
      // BLOCK_90: the school rotation config gives only today's A or B day (4 blocks); TRADITIONAL_45: all 8 periods.
      expect(periods.length, "today's periods").toBe(model === "TRADITIONAL_45" ? 8 : 4);
      if (model === "BLOCK_90") expect(new Set(periods.map((p) => p.periodLabel[0])).size, "one A/B day only").toBe(1);
      expect(periods.every((p) => p.classId === DEMO_WORLD_CLASSES[persona.classKey]), "own class only").toBe(true);
      const minutes = (t: string | null) => Number(t!.slice(0, 2)) * 60 + Number(t!.slice(3));
      expect(new Set(periods.map((p) => minutes(p.endTime) - minutes(p.startTime)))).toEqual(new Set([PERIOD_MINUTES[model]]));
    }
    const entry = page.locator("a[data-school-day-entry]");
    if (model === "BLOCK_90") {
      // No admitted 90-minute content exists, so the governed policy admits no School Day for School B (honest state).
      await expect(page.locator("h1")).toBeVisible();
      await expect(entry).toHaveCount(0);
      expect((await page.goto("/learn/day"))?.status()).toBe(404);
      if (isWeekday()) {
        // Each empty 90-minute block says so: no 45-minute lesson is stretched into it (owner 12-15).
        const day = (await (await page.request.get("/api/student/today")).json()).schoolDay as { items?: Array<{ contentNote?: string | null }> } | null;
        expect(day?.items?.length, "four blocks in Today").toBe(4);
        expect(day!.items!.every((i) => i.contentNote === BLOCK_CONTENT_GAP_NOTE), "every empty block labelled").toBe(true);
      }
    } else {
      await expect(entry).toBeVisible();
      await entry.click();
      await expect(page).toHaveURL(/\/learn\/day$/);
      if (!isWeekday()) await expect(page.locator("[data-day-empty]")).toBeVisible();
      else {
        await expect(page.locator("[data-day-type]"), "traditional: no A/B label").toHaveCount(0);
        const bindings = page.locator("nav[aria-label=\"Today's schedule\"] [data-binding]");
        await expect(bindings).toHaveCount(8);
        const kinds = await bindings.evaluateAll((els) => els.map((e) => e.getAttribute("data-binding")));
        // G4: P1-P6 own-course 45-minute lessons, P7/P8 pending allocation gaps. G9: every period an honest gap.
        expect(kinds).toEqual(persona.grade === 4 ? ["LESSON", "LESSON", "LESSON", "LESSON", "LESSON", "LESSON", "GAP", "GAP"] : Array(8).fill("GAP"));
        if (persona.grade === 4) {
          await bindings.first().click();
          await expect(page.locator("[data-day-lesson]")).toBeVisible();
          const open = page.locator("a[data-day-open]");
          if (await open.count()) {
            await open.click();
            await expect(page).toHaveURL(/\/learn\/preview\//);
            await expect(page.locator("[data-lesson-player-v2], [data-preview-refusal]").first()).toBeAttached({ timeout: 20_000 });
            await page.goBack();
          }
        }
      }
      await page.locator("a[data-day-home]").first().click();
      await expect(page).toHaveURL(/\/student\/today$/);
    }
    // Protected authority: a student can never call teacher/admin/MOE/platform data routes.
    for (const path of [`/api/teacher/students/${persona.studentId}`, `/api/admin/students/${persona.studentId}`, "/api/moe/dashboard", "/api/platform/schools"])
      expect([401, 403, 404], `${persona.personaId} ${path}`).toContain(await status(page.request, path));
    await signOut(page);
    if (isWeekday()) {
      // Teacher <-> student consistency: the class teacher's periods today for this class are exactly the student's.
      await signIn(page, TEACHER_OF[persona.classKey], "TEACHER");
      const mine = ((await (await page.request.get("/api/teacher/timetable/today")).json()).periods ?? []) as Period[];
      expect(mine.filter((p) => p.classId === DEMO_WORLD_CLASSES[persona.classKey]).map((p) => p.id).sort()).toEqual(periods.map((p) => p.id).sort());
      expect(mine.every((p) => Object.values(DEMO_WORLD_CLASSES).includes(p.classId) && p.classId === DEMO_WORLD_CLASSES[persona.classKey]), "teacher sees own class only").toBe(true);
      await signOut(page);
    }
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

// Pilot acceptance G7.answer-key-payload-scan: nothing a learner's browser receives (JSON, RSC flight data, HTML) names an
// answer-key field, before the learner has answered anything. Field NAMES only; values and bodies are never printed.
const ANSWER_KEY_FIELD = /\\?"(correctIndex|correctAnswers?|correctOption|answerKey|acceptableAnswers|scoringExplanation|scoringGuide(ResourceId)?|markScheme)\\?"\s*:/i;
test("student 1A: no learner response carries an answer-key field (Today, School Day, lesson player)", async ({ page }) => {
  const hits: string[] = [];
  let scanned = 0;
  page.on("response", async (r) => {
    const url = new URL(r.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.port !== "3100") return; // the app only, never the test IdP (:3199)
    const type = r.headers()["content-type"] ?? "";
    if (!/json|html|text\/x-component|javascript|text\/plain/.test(type) || url.pathname.startsWith("/_next/static/")) return;
    const text = await r.text().catch(() => "");
    scanned++;
    const m = ANSWER_KEY_FIELD.exec(text);
    if (m) hits.push(`${url.pathname} -> ${m[1]}`);
  });
  await signIn(page, "student1A", "STUDENT");
  await page.goto("/student/today");
  await page.request.get("/api/student/today");
  let openedLesson = false;
  const entry = page.locator("a[data-school-day-entry]");
  if (await entry.count()) {
    await entry.click();
    const lesson = page.locator("nav[aria-label=\"Today's schedule\"] [data-binding=LESSON]");
    if (await lesson.count()) {
      await lesson.first().click();
      const open = page.locator("a[data-day-open]");
      if (await open.count()) {
        await open.click();
        await expect(page.locator("[data-lesson-player-v2], [data-preview-refusal]").first()).toBeAttached({ timeout: 20_000 });
        openedLesson = (await page.locator("[data-lesson-player-v2]").count()) > 0;
      }
    }
  }
  await page.waitForLoadState("networkidle");
  test.info().annotations.push({ type: "answer-key scan (counts only)", description: `responses=${scanned} lessonPlayerOpened=${openedLesson} hits=${hits.length}` });
  process.stdout.write(`DIAGNOSTIC probe answer-key scan: responses=${scanned} lessonPlayerOpened=${openedLesson} hits=${hits.length}${hits.length ? ` [${hits.join(" | ")}]` : ""}\n`);
  expect(scanned, "the scan saw learner responses").toBeGreaterThan(0);
  expect(hits, "no answer-key field reaches the learner's browser").toEqual([]);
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
  try {
    expect(await academicSnapshot(db, READ_AUDITS)).toEqual(before);
    // The exempted rows are evidence, not noise: the MOE dashboard visit (test 12) wrote its read audit, and only that user did.
    const reads = await db.auditLog.findMany({ where: { action: { in: [...READ_AUDITS] } }, select: { userId: true, resourceType: true } });
    expect(reads.length, "exactly one audited MOE placement-analytics view (the single test-12 dashboard visit)").toBe(1);
    expect(reads.every((r) => r.userId === DEMO_WORLD_USERS.moe.id && r.resourceType === "national_placement_analytics"), "only the MOE official's view").toBe(true);
  } finally { await db.$disconnect(); }
  assertNoExternalCalls();
});
