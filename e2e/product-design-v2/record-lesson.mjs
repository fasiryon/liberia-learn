import { chromium } from "@playwright/test";
import { createServer } from "vite";
import fs from "node:fs/promises";
/**
 * Films one class lesson from the first page to the hand-in, on a laptop and on a phone, for people who review the look.
 * Production components with made-up answers from the server; it proves no sign-in, record or device.
 */
const out = process.env.LESSON_OUT ?? "artifacts/student-lesson-film", port = Number(process.env.HARNESS_PORT ?? 3191);
await fs.mkdir(out, { recursive: true });
const config = { configFile: "e2e/product-design-v2/vite.config.ts" };
const server = await createServer({ ...config, server: { strictPort: true, port } }); await server.listen();
const loader = await createServer({ ...config, optimizeDeps: { noDiscovery: true, include: [] }, server: { middlewareMode: true }, appType: "custom" });
const legacy = await loader.ssrLoadModule("/legacyLessonFixtures.ts"); await loader.close();
const browser = await chromium.launch({ headless: true });
const url = `http://127.0.0.1:${port}/student/lessons/${legacy.LEGACY_WORK_ID}?grade=7&mode=`;
// The first load builds the page and its styles. It happens off camera, so that no film opens with a blank screen.
{ const first = await browser.newPage(); await first.goto(url + "light", { timeout: 150000 }); await first.locator("main, #root > *").first().waitFor({ timeout: 150000 }); await first.close(); }
const film = async (name, size, mode) => {
  const context = await browser.newContext({ viewport: size, recordVideo: { dir: out, size } });
  await context.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/experience")) return route.fulfill({ status: 404, json: { error: "not_found" } });
    return route.fulfill({ json: path.startsWith("/api/curriculum/") ? legacy.legacyCurriculumResponse() : path.startsWith("/api/student/work/") ? legacy.legacyWorkResponse() : {} });
  });
  const page = await context.newPage(); page.setDefaultTimeout(60000); page.setDefaultNavigationTimeout(150000);
  await page.goto(url + mode); await page.locator("[data-lesson-step]").waitFor();
  const here = () => page.locator("[data-lesson-step]").getAttribute("data-lesson-step"), next = page.locator(".ll3-footer button").last(), seen = [];
  for (let i = 0; i < 40; i++) {
    seen.push(await here()); await page.waitForTimeout(900);
    await page.mouse.wheel(0, 500); await page.waitForTimeout(500);
    const choice = page.locator(".ll6-choices label").first(); if (await choice.count()) { await choice.click(); await page.waitForTimeout(500); }
    if (await here() === "hand-in") break;
    await next.click();
  }
  await page.waitForTimeout(1200); await context.close(); await page.video().saveAs(`${out}/${name}.webm`); await page.video().delete();
  if (seen.at(-1) !== "hand-in") throw new Error(`${name} stopped at ${seen.at(-1)}`);
  console.log(`Filmed ${name}: ${seen.length} steps to the hand-in`);
};
try { await Promise.all([film("lesson-laptop-light", { width: 1280, height: 720 }, "light"), film("lesson-phone-dark", { width: 390, height: 844 }, "dark")]); }
finally { await browser.close(); await server.close(); }
process.exit(process.exitCode ?? 0);
