// Two pupils on one tablet, in a real browser with its real storage: each keeps only their own place and answers.
// The harness has no server session and no offline worker: opening the site offline is checked on the built app.
import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { createServer } from "vite";
const port = Number(process.env.HARNESS_PORT ?? 3191), base = `http://127.0.0.1:${port}`;
const server = await createServer({ configFile: "e2e/product-design-v2/vite.config.ts", server: { port, strictPort: true } });
await server.listen();
const browser = await chromium.launch({ headless: true });
try {
  const body = "## Introduction\n\nWhy numbers matter to a market seller.\n\n## Reading large numbers\n\nGroup the digits in threes.";
  const work = { id: "w1", contentId: "c1", contentVersion: "1", contentHash: null, title: "Large numbers", subject: "MATHEMATICS", grade: 4, teacherName: "Ms. Test", classFormat: "standard", schoolName: "School", bodyStandard: body, bodyBlock: null, body,
    deliveryProfile: { exitTicket: { questions: [{ index: 0, question: "What is the value of the 5?", type: "mcq", choices: ["5,000", "500,000"] }] } }, objectives: ["Read large numbers."], pseudoLabs: [], simulationDefinitions: [], status: "not_started", completedAt: null, audio: { status: "NOT_GENERATED" }, activeVideo: null, takeawaySummary: null, problemSets: [] };
  const serve = async (context) => {
    await context.route("**/api/**", (route) => route.fulfill({ json: {} }));
    await context.route("**/api/student/work/**", (route) => route.fulfill({ json: work }));
    await context.route("**/api/student/lessons/*/experience*", (route) => route.fulfill({ status: 404, json: {} }));
  };
  const context = await browser.newContext({ viewport: { width: 768, height: 1024 } }); await serve(context);
  const page = await context.newPage(), errors = []; page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultNavigationTimeout(120000);
  const open = async (pupil, section = "") => { await page.goto(`${base}/student/lessons/w1?grade=4&pupil=${pupil}${section && `&section=${section}`}`); await page.locator("[data-lesson-step]").waitFor(); await page.waitForTimeout(500); };
  const step = () => page.locator("[data-lesson-step]").getAttribute("data-lesson-step");
  const answer = page.locator(".ll6-choices input").nth(1);
  const keys = () => page.evaluate(() => Object.keys({ ...sessionStorage }).filter((key) => /^(ll-read|lesson_progress)/.test(key)));

  await open("pupil-a", "question-1"); await answer.check(); await page.waitForTimeout(700);
  await page.reload(); await answer.waitFor(); await page.waitForTimeout(500);
  assert.equal(await answer.isChecked(), true, "a refresh keeps the pupil's own answer");

  await open("pupil-b"); assert.equal(await step(), "overview", "the next pupil starts at the beginning");
  await open("pupil-b", "question-1"); assert.equal(await answer.isChecked(), false, "a link to a step brings no answers");
  await page.evaluate(() => localStorage.setItem("liberialearn_user_id", "pupil-a"));
  await open("pupil-b", "question-1"); assert.equal(await answer.isChecked(), false, "an identity left in storage does not count");

  await open("pupil-a", "question-1"); assert.equal(await answer.isChecked(), true, "the first pupil finds their answer again");

  const before = (await keys()).sort(); await open("", "question-1"); await answer.check(); await page.waitForTimeout(700);
  assert.deepEqual((await keys()).sort(), before, "nothing is kept for an unknown pupil");
  assert.deepEqual(errors, []); await context.close();

  const denied = await browser.newContext(); await serve(denied);
  await denied.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); } }));
  const reader = await denied.newPage(); await reader.goto(`${base}/student/lessons/w1?grade=4&pupil=pupil-b`);
  await reader.locator("[data-lesson-step='overview']").waitFor(); await denied.close();
  console.log("shared tablet: all checks passed");
} finally { await browser.close(); await server.close(); }
