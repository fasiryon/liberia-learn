import { chromium } from "@playwright/test";
import { createRequire } from "node:module";
import { createServer } from "vite";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
/**
 * The lesson page in the approved look: light and dark, four school colours, laptop and phone, for an
 * older text lesson, a class lesson and a new-format lesson. Production components with made-up
 * answers from the server; not sign-in, real records or device proof.
 */
const out = process.env.LESSON_OUT ?? "artifacts/student-lesson-look";
const port = Number(process.env.HARNESS_PORT ?? 3191);
const base = `http://127.0.0.1:${port}`;
await fs.mkdir(out, { recursive: true });
const config = { configFile: "e2e/product-design-v2/vite.config.ts" };
const server = await createServer({ ...config, server: { strictPort: true, port } });
await server.listen();
const loader = await createServer({ ...config, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: "custom" });
const legacy = await loader.ssrLoadModule("/legacyLessonFixtures.ts");
const native = await loader.ssrLoadModule("/lessonFixtures.ts");
await loader.close();
const axeSource = await fs.readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ reducedMotion: "reduce" });
await context.route("**/api/**", (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith("/experience")) return path.includes("new-format") ? route.fulfill({ json: { ...native.runtimeLessonDelivery(6, { labAuthorized: false }), lessonId: "new-format", routeTarget: { kind: "CONTENT", contentId: "new-format" }, authorizedLabLinks: [] } }) : route.fulfill({ status: 404, json: { error: "not_found" } });
  if (path.startsWith("/api/curriculum/")) return route.fulfill({ json: legacy.legacyCurriculumResponse() });
  if (path.startsWith("/api/student/work/")) return route.fulfill({ json: legacy.legacyWorkResponse() });
  return route.fulfill({ json: {} });
});
const errors = [], problems = [];
const PAGES = {
  library: ["/student/lesson/old-text?grade=7", "[data-reading-layout=playlist]"],
  slides: ["/student/lesson/old-text?grade=7&view=slides", "[data-reading-layout=playlist]"],
  class: [`/student/lessons/${legacy.LEGACY_WORK_ID}?grade=7`, "[data-reading-layout=playlist]"],
  new: ["/student/lesson/new-format?grade=6", "[data-lesson-player-v2]"],
};
const COLOURS = { gold: "", blue: "#123a7a", yellow: "#fff3b0", black: "#0c0c0c" };
const open = async () => { const tab = await context.newPage(); tab.setDefaultTimeout(60000); tab.setDefaultNavigationTimeout(120000); tab.on("pageerror", (error) => errors.push(error.message)); return tab; };
try {
  await Promise.all(Object.entries(PAGES).map(async ([name, [path, ready]]) => {
    const page = await open();
    for (const mode of ["light", "dark"]) for (const [colour, value] of Object.entries(COLOURS)) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${base}${path}&mode=${mode}${value ? `&colour=${encodeURIComponent(value)}` : ""}`); await page.locator(ready).waitFor();
      if (name === "slides") await page.getByRole("button", { name: /^slides$/i }).click();
      await page.evaluate(axeSource);
      for (const width of [1280, 390, 320]) {
        await page.setViewportSize({ width, height: width > 700 ? 800 : 844 }); await page.waitForTimeout(80);
        const bad = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, small: [...document.querySelectorAll(".pdv2-lesson button")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 44).map((e) => e.textContent || e.ariaLabel) }));
        if (bad.wide || bad.small.length) problems.push({ name, mode, colour, width, ...bad });
        if (width === 320) continue;
        const scan = await page.evaluate(() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] }));
        for (const v of scan.violations.filter((v) => ["serious", "critical"].includes(v.impact))) problems.push({ name, mode, colour, width, rule: v.id, nodes: v.nodes.slice(0, 3).map((n) => `${n.html.slice(0, 130)} | ${n.any[0]?.message ?? ""}`) });
        await page.screenshot({ path: `${out}/${name}-${mode}-${colour}-${width}.png` });
      }
    }
    await page.close();
  }));
  // The pupil's choice works inside the lesson, where the tabs are hidden, and a lab keeps its dark screen.
  const page = await open();
  await page.goto(`${base}${PAGES.library[0]}&mode=light`); await page.locator(PAGES.library[1]).waitFor();
  const frame = page.locator(".pdv2-lesson"); assert.equal(await frame.getAttribute("data-mode"), "light");
  await page.getByRole("button", { name: "Switch to dark" }).click(); assert.equal(await frame.getAttribute("data-mode"), "dark");
  const lit = () => page.locator(".ll4-parts > i[data-on]").count();
  assert.equal(await lit(), 1); await page.getByRole("button", { name: /^Next/ }).first().click(); assert.equal(await lit(), 2, "the bar follows the part being read");
  // On a phone the class lesson has one row of steps, and sending the answers is offered once, under the questions.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}${PAGES.class[0]}&mode=light`); await page.locator(PAGES.class[1]).waitFor();
  const steps = page.getByRole("navigation", { name: "Lesson steps" }), submit = page.getByRole("button", { name: "Submit Assessment" });
  assert.match(await steps.innerText(), /Step \d of 4/); assert.ok((await steps.boundingBox()).height < 80, "one row");
  assert.equal(await submit.count(), 1); assert.equal(await page.locator("[data-section-id=exit-ticket]").getByRole("button", { name: "Submit Assessment" }).count(), 1);
  await submit.scrollIntoViewIfNeeded(); assert.equal(await submit.isEnabled(), true); await submit.click({ trial: true }); await page.screenshot({ path: `${out}/class-submit-390.png` });
  await page.goto(`${base}/student/labs/mount-coffee-hydropower?showcase=all&grade=7&mode=light`); await page.locator(".pdv2-focused").waitFor();
  assert.equal(await page.locator(".pdv2-focused").getAttribute("data-mode"), null, "labs keep their dark screen");
  assert.deepEqual(errors, []); assert.deepEqual(problems, []);
  console.log("PASS lesson look");
} finally {
  await fs.writeFile(`${out}/results.json`, JSON.stringify({ problems, errors }, null, 1)); await browser.close(); await server.close();
}
process.exit(process.exitCode ?? 0);
