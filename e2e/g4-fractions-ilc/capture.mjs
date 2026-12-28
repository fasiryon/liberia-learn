import { chromium } from "@playwright/test";
import fs from "node:fs/promises";
/**
 * Owner directive D evidence + AU-3 r3 verdict item 4 (answer leakage across learner surfaces). For every LEARNER page
 * (each lesson scene, each assessment resource, the paper sheet) at mobile (390x844) and desktop (1280x800):
 *   1. learner JSON/JS: every response body the page downloads from the harness origin;
 *   2. page source: the serialized DOM;
 *   3. print/export: the page's text under print media emulation;
 *   4. offline cache: IndexedDB (every database and store), Cache Storage, localStorage and sessionStorage after the visit;
 * is scanned for every teacher-only statement (keys' explanations, model answers, rubric descriptors, the lesson's
 * teacher-only expectedObservation, teacher-document answer/key/rubric sections), computed in Node from the teacher model.
 * Positive control: the teacher-only page MUST contain them (proves the detector works).
 * Also: screenshots, horizontal overflow, page errors and off-origin requests.
 */
const out = process.env.ILC_OUT ?? "artifacts/g4-fractions-ilc";
await fs.mkdir(out, { recursive: true });
const base = "http://127.0.0.1:3194";
const SECRETS = (globalThis.__ilcSecrets ?? []).map((s) => s.toLowerCase().replace(/\s+/g, " "));
if (SECRETS.length === 0) throw new Error("no teacher secrets supplied: the leak scan would be vacuous");
const norm = (t) => t.toLowerCase().replace(/\s+/g, " ").replace(/\\n/g, " ");
const SIZES = { mobile: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };
const browser = await chromium.launch({ headless: true });
const evidence = { secrets: SECRETS.length, shots: [], overflow: [], errors: [], offOrigin: [], scenes: [], learnerPagesScanned: 0, unreadResponses: [],
  leaks: { learnerJson: [], pageSource: [], print: [], offlineCache: [] }, positiveControl: null };

const dumpStorage = (page) => page.evaluate(async () => {
  const parts = [];
  try { for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    for (const store of [...db.objectStoreNames]) {
      const all = await new Promise((res) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
      parts.push(`idb:${name}/${store}:${JSON.stringify(all)}`);
    }
    db.close();
  } } catch (e) { parts.push(`idb-error:${e}`); }
  try { for (const key of await caches.keys()) { const c = await caches.open(key); for (const req of await c.keys()) parts.push(`cache:${req.url}:${await (await c.match(req)).text()}`); } } catch (e) { parts.push(`cache-error:${e}`); }
  parts.push(`local:${JSON.stringify({ ...localStorage })}`, `session:${JSON.stringify({ ...sessionStorage })}`);
  return parts.join("\n");
});
const scan = (surface, where, text) => { const t = norm(text); for (const s of SECRETS) if (t.includes(s)) evidence.leaks[surface].push({ where, secret: s.slice(0, 90) }); for (const m of String(text).matchAll(/(?<![A-Za-z0-9_])["']?(correctIndex|correctOptionIds?|expectedOptionId|formativeKey|optionFeedback|feedback|modelAnswer|scoringSpec)(?![A-Za-z0-9_])["']?\s*:/g)) evidence.leaks[surface].push({ where, secret: `protected field ${m[1]}` }); };

for (const [size, viewport] of Object.entries(SIZES)) {
  const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(120000); page.setDefaultNavigationTimeout(180000);
  page.on("pageerror", (e) => evidence.errors.push(`${size}: ${e.message}`));
  let bodies = [];
  page.on("request", (r) => { const u = r.url(); if (!u.startsWith(base) && !u.startsWith("data:")) evidence.offOrigin.push(u); });
  page.on("response", async (r) => { if (r.url().startsWith(base)) { const type = r.headers()["content-type"] ?? ""; if (/^(image|font|audio|video)\//.test(type)) return; try { bodies.push(await r.text()); } catch (e) { evidence.unreadResponses.push(`${r.url()}: ${e}`); } } });
  const shot = async (name) => {
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) evidence.overflow.push(`${size}/${name}`);
    const file = `${out}/${size}-${name}.png`; await page.screenshot({ path: file, fullPage: true }); evidence.shots.push(file);
  };
  const visitLearner = async (url, name, ready) => {
    bodies = [];
    await page.goto(`${base}${url}`); await page.locator(ready).first().waitFor(); await page.waitForTimeout(300);
    await shot(name);
    const where = `${size}/${name}`;
    for (const b of bodies) scan("learnerJson", where, b);
    scan("pageSource", where, await page.content());
    await page.emulateMedia({ media: "print" }); scan("print", where, await page.evaluate(() => document.body.innerText)); await page.emulateMedia({ media: "screen" });
    scan("offlineCache", where, await dumpStorage(page));
    evidence.learnerPagesScanned++;
  };
  await page.goto(`${base}/?view=lesson`); await page.locator("[data-scene-id]").first().waitFor();
  const ids = await page.evaluate(() => window.__ilcScenes);
  for (const [i, id] of ids.entries()) {
    await visitLearner(`/?view=lesson&scene=${encodeURIComponent(id)}`, `lesson-${String(i + 1).padStart(2, "0")}-${id}`, "[data-scene-id]");
    if (size === "mobile") evidence.scenes.push({ requested: id, shown: await page.locator("[data-scene-id]").first().getAttribute("data-scene-id") });
  }
  for (const r of ["classwork", "quiz", "homework", "retention", "transfer", "extension"]) await visitLearner(`/?view=assessment&resource=g4-frac-obj4-${r}`, `assess-${r}`, "#main-content");
  await visitLearner("/?view=paper", "paper", "#main-content");
  // Positive control: the teacher-only page carries the secrets (else the scan proves nothing).
  bodies = [];
  await page.goto(`${base}/?view=teacher`); await page.locator("[data-teacher-only]").waitFor(); await shot("teacher-only-keys");
  const teacherText = norm(await page.content());
  const found = SECRETS.filter((s) => teacherText.includes(s)).length;
  if (size === "mobile") evidence.positiveControl = { teacherPageSecretsFound: found, of: SECRETS.length };
  await context.close();
}
await browser.close();
evidence.label = "MOCKED COMPONENT DEMONSTRATION (canonical AU-3 r3; refused by the governed factory; not an integrated learning journey)";
await fs.writeFile(`${out}/evidence.json`, JSON.stringify(evidence, null, 1));
const leakCount = Object.values(evidence.leaks).reduce((n, l) => n + l.length, 0);
console.log(JSON.stringify({ shots: evidence.shots.length, learnerPagesScanned: evidence.learnerPagesScanned, secrets: evidence.secrets, positiveControl: evidence.positiveControl,
  leakCount, leaksBySurface: Object.fromEntries(Object.entries(evidence.leaks).map(([k, v]) => [k, v.length])), firstLeaks: Object.values(evidence.leaks).flat().slice(0, 6),
  overflow: evidence.overflow, errors: evidence.errors.slice(0, 5), offOrigin: evidence.offOrigin.slice(0, 5),
  scenesOpened: `${evidence.scenes.filter((s) => s.requested === s.shown).length}/${evidence.scenes.length}` }, null, 1));
// Fail closed: an unread learner response is unscanned, and the positive control must find EVERY secret on the teacher page.
if (leakCount > 0 || evidence.unreadResponses.length > 0 || !evidence.positiveControl || evidence.positiveControl.teacherPageSecretsFound !== evidence.positiveControl.of) process.exitCode = 1;
