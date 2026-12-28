import { chromium } from "@playwright/test";
import fs from "node:fs/promises";
/**
 * Owner 2026-11-20 decision 5, browser evidence for SET_GROUPS (teaching-blocks/1.4.0, draft):
 *  - TEACH, keyboard only (no mouse): share, take 3 groups, write a REVERSED fraction -> the reversal feedback; correct
 *    it -> "Correct." and the block reports done;
 *  - INDEPENDENT, touch taps (hasTouch, 390 px): a WRONG answer completes exactly like a right one, with no feedback,
 *    no running total and no check button;
 *  - screenshots at 390 and 1280; horizontal overflow; page errors.
 */
const out = process.env.ILC_OUT ?? "artifacts/g4-fractions-ilc";
await fs.mkdir(out, { recursive: true });
const base = "http://127.0.0.1:3194/?view=manipulative";
const browser = await chromium.launch({ headless: true });
const ev = { keyboard: {}, touch: {}, overflow: [], errors: [], shots: [] };
const fail = (m) => { ev.failure = m; throw new Error(m); };

// 1. TEACH, keyboard only (desktop).
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const page = await ctx.newPage(); page.on("pageerror", (e) => ev.errors.push(e.message));
  await page.goto(base); await page.locator('[data-set-groups="demo-teach"]').waitFor();
  const teach = page.locator('[data-set-groups="demo-teach"]');
  const press = async (locator, key = "Enter", times = 1) => { await locator.focus(); for (let i = 0; i < times; i++) await page.keyboard.press(key); };
  await press(teach.getByRole("button", { name: "Share one to each group" }), "Enter", 3);
  for (const g of [1, 2, 3]) await press(teach.getByRole("button", { name: `Take group ${g}` }), "Space");
  const type = async (label, text) => { await teach.getByLabel(label).focus(); await page.keyboard.type(text); };
  await type("Top number (numerator)", "4"); await type("Bottom number (denominator)", "3");
  await type("How many mangoes did you take?", "9"); await type("Explain why your answer is right.", "I shared 12 mangoes into 4 equal groups of 3 and took 3 groups.");
  await press(teach.getByRole("button", { name: "Check my work" }));
  ev.keyboard.afterReversed = (await teach.locator('[role="status"]').allInnerTexts()).join(" | ");
  if (!/swapped/.test(ev.keyboard.afterReversed)) fail("no reversal feedback in TEACH mode");
  ev.keyboard.liveRegion = await teach.locator('[aria-live="polite"]').innerText();
  await teach.getByLabel("Top number (numerator)").fill(""); await type("Top number (numerator)", "3");
  await teach.getByLabel("Bottom number (denominator)").fill(""); await type("Bottom number (denominator)", "4");
  await press(teach.getByRole("button", { name: "Check my work" }));
  ev.keyboard.afterCorrect = (await teach.locator('[role="status"]').allInnerTexts()).join(" | ");
  ev.keyboard.done = await page.evaluate(() => window.__done?.["demo-teach"] ?? false);
  if (!/^Correct\./.test(ev.keyboard.afterCorrect) || !ev.keyboard.done) fail("TEACH correct path did not complete");
  ev.keyboard.focusVisible = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== "none" || getComputedStyle(document.activeElement).boxShadow !== "none");
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) ev.overflow.push("desktop");
  await page.screenshot({ path: `${out}/desktop-manipulative.png`, fullPage: true }); ev.shots.push("desktop-manipulative.png");
  await ctx.close();
}
// 2. INDEPENDENT, touch (mobile): a wrong answer completes with no feedback.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const page = await ctx.newPage(); page.on("pageerror", (e) => ev.errors.push(e.message));
  await page.goto(base); await page.locator('[data-set-groups="demo-independent"]').waitFor();
  const ind = page.locator('[data-set-groups="demo-independent"]');
  for (let i = 0; i < 3; i++) await ind.getByRole("button", { name: "Share one to each group" }).tap();
  await ind.getByRole("button", { name: "Take group 1" }).tap();
  ev.touch.targetHeights = await ind.locator("button").evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
  await ind.getByLabel("Top number (numerator)").fill("4"); await ind.getByLabel("Bottom number (denominator)").fill("1");
  await ind.getByLabel("How many mangoes did you take?").fill("4"); await ind.getByLabel("Explain why your answer is right.").fill("Because I counted the mangoes in the groups.");
  const text = await ind.innerText();
  ev.touch.done = await page.evaluate(() => window.__done?.["demo-independent"] ?? false);
  ev.touch.noFeedback = !/Correct\.|Not yet\.|swapped|taken altogether|Check my work/.test(text);
  if (!ev.touch.done || !ev.touch.noFeedback) fail("INDEPENDENT integrity failed");
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) ev.overflow.push("mobile");
  await page.screenshot({ path: `${out}/mobile-manipulative.png`, fullPage: true }); ev.shots.push("mobile-manipulative.png");
  await ctx.close();
}
await browser.close();
await fs.writeFile(`${out}/manipulative-evidence.json`, JSON.stringify(ev, null, 1));
console.log(JSON.stringify(ev, null, 1));
if (ev.overflow.length || ev.errors.length) process.exitCode = 1;
