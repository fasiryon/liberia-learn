import { writeFileSync } from "node:fs";
/** Looks at the public front page in a real browser: node e2e/front-page/run.mjs. FRONT_OUT keeps pictures; FRONT_FILM=1 also plays the real film. */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright";

const root = fileURLToPath(new URL(".", import.meta.url));
const server = await createServer({ configFile: "e2e/product-design-v2/vite.config.ts", root, server: { strictPort: true } });
await server.listen();
const base = `http://127.0.0.1:${server.config.server.port}`, out = process.env.FRONT_OUT, realFilm = process.env.FRONT_FILM === "1";
const browser = await chromium.launch();
// The first load builds the site's styles, which can take half a minute on a busy computer. The checks below keep the normal limit.
{ const first = await browser.newPage(); await first.goto(base, { timeout: 120_000 }); await first.close(); }
try {
  for (const mode of ["light", "dark"]) await Promise.all([[1440, 900], [1280, 800], [1024, 768], [768, 1024], [390, 844], [320, 640]].map(async ([width, height]) => {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage(), errors = [], asked = [], at = `${mode} ${width}`;
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => { if (!request.url().startsWith(base) && !request.url().startsWith("data:")) asked.push(request.url()); });
    if (!realFilm) await page.route(/youtube/, (route) => route.fulfill({ contentType: "text/html", body: "<body style='background:#345'>film</body>" }));
    await page.goto(`${base}/?mode=${mode}`); await page.waitForSelector("h1");
    const look = () => page.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, tall: document.documentElement.scrollHeight,
      ministry: [...document.querySelectorAll("a[href='/moe/login']")].filter((el) => el.getBoundingClientRect().width > 0).length,
      overlap: [...document.querySelectorAll("header > *")].filter((el) => el.offsetWidth).some((el, i, all) => i > 0 && all[i - 1].getBoundingClientRect().left + all[i - 1].scrollWidth > el.getBoundingClientRect().left),
      tight: [...document.querySelectorAll(".vm-journey span")].filter((el) => { const r = el.getBoundingClientRect(), box = document.querySelector(".vm").getBoundingClientRect(); return r.left < box.left + 8 || r.right > box.right - 8; }).map((el) => el.textContent),
      small: [...document.querySelectorAll("header a, header button, main a, main button, main input")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.width < 44 || r.height < 44); }).map((el) => el.textContent) }));
    const seen = await look();
    assert.deepEqual(seen.tight, [], `${at}: a stage name touches the edge`);
    const near = await page.evaluate(() => { const r = [...document.querySelectorAll(".vm-journey span")].map((el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); }); return r.slice(1).map((v, i) => v.left - r[i].right); });
    assert.ok(near.length === 4 && Math.min(...near) >= 6, `${at}: stage names touch: ${near}`);
    assert.deepEqual([seen.wide, seen.small, seen.overlap, seen.ministry], [false, [], false, 1], at);
    assert.deepEqual(asked.filter((url) => /youtube|ytimg/.test(url)), [], `${at}: the film must not load by itself`);
    await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
    const axe = await page.evaluate(async () => globalThis.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }));
    assert.deepEqual(axe.violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(" "))]), [], at);
    if (out) await page.screenshot({ path: `${out}/front-${mode}-${width}.png`, fullPage: true });
    // The map's credit: one small button in its corner; open it is whole, readable and moves nothing.
    const button = page.locator(".vm-credit summary");
    const spot = await page.evaluate(() => { const b = document.querySelector(".vm-credit summary").getBoundingClientRect(), f = document.querySelector(".vm-map").getBoundingClientRect(); return [Math.round(f.right - b.right), Math.round(f.bottom - b.bottom), b.width, b.height]; });
    assert.deepEqual(spot, [0, 0, 44, 44], `${at}: the credit button is not in the corner of the map`);
    const covered = await page.evaluate(() => { const b = document.querySelector(".vm-credit summary svg").getBoundingClientRect(); return [...document.querySelectorAll(".vm-counties path")].filter((el) => { const m = el.getScreenCTM(); for (let x = b.left; x <= b.right; x += 2) for (let y = b.top; y <= b.bottom; y += 2) if (el.isPointInFill(new DOMPoint(x, y).matrixTransform(m.inverse()))) return true; return false; }).map((el) => el.dataset.county); });
    assert.deepEqual(covered, [], `${at}: the credit button lies on a county`);
    await button.focus(); await page.keyboard.press("Enter"); await page.waitForSelector(".vm-credit-text");
    const credit = await page.evaluate(() => { const c = document.querySelector(".vm-credit-text").getBoundingClientRect(), h = document.querySelector(".fp-hero").getBoundingClientRect();
      return { inside: c.top >= h.top && c.bottom <= h.bottom && c.left >= 0 && c.right <= innerWidth, small: [...document.querySelectorAll(".vm-credit a, .vm-credit summary")].filter((el) => el.getBoundingClientRect().height < 44).length, links: document.querySelectorAll(".vm-credit a").length, height: Math.round(c.height), room: Math.round(h.bottom - c.top) }; });
    assert.deepEqual([credit.inside, credit.small, credit.links], [true, 0, 4], `${at}: the open credit ${JSON.stringify(credit)}`);
    assert.deepEqual([(await look()).tall, (await look()).wide], [seen.tall, false], `${at}: the open credit moves the page`);
    const openAxe = await page.evaluate(async () => globalThis.axe.run(document.querySelector(".vm"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }));
    assert.deepEqual(openAxe.violations.map((v) => v.id), [], `${at}: the open credit`);
    if (out) await page.locator(".vm").screenshot({ path: `${out}/credit-${mode}-${width}.png` });
    await page.keyboard.press("Escape"); assert.equal(await page.locator(".vm-credit[open]").count(), 0, `${at}: Escape`);
    assert.equal(await button.evaluate((el) => el === document.activeElement), true, `${at}: the focus is lost`);
    // The film stands on blue, green and the label: a ring of one colour is lost on one of them.
    await page.keyboard.press("Tab"); await page.locator(".fp-film button").focus();
    const ring = await page.locator(".fp-film button").evaluate((el) => [getComputedStyle(el).outlineColor, getComputedStyle(el, "::after").borderTopColor, getComputedStyle(el, "::after").borderTopWidth]);
    assert.deepEqual(ring, ["rgb(245, 240, 232)", "rgb(26, 26, 24)", "3px"], `${at}: the film needs a light and a dark focus ring`);
    await page.keyboard.press("Enter");
    await page.waitForSelector("iframe");
    const film = await page.locator("iframe").evaluate((el) => { const r = el.getBoundingClientRect(); return { shape: r.width / r.height, height: r.height, width: r.width, left: r.left, right: innerWidth - r.right, screen: innerHeight }; });
    assert.ok(Math.abs(film.shape - 4 / 3) < 0.02 && film.height <= film.screen && film.left >= 0 && film.right >= 0, `${at}: ${JSON.stringify(film)}`);
    assert.equal((await look()).wide, false, `${at}: playing`);
    if (out && mode === "light") { if (realFilm) await page.waitForTimeout(6000); await page.locator(".fp-film").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/film-${width}.png` }); }
    console.log(at, `${seen.tall}px tall; film ${Math.round(film.width)} x ${Math.round(film.height)}`);
    assert.deepEqual(errors, [], at);
    await context.close();
  }));
  // The Credits page that the footer and the map's credit lead to.
  await Promise.all([1280, 390, 320].map(async (width) => { const page = await browser.newPage({ viewport: { width, height: 800 } }); await page.goto(`${base}/?page=credits`); await page.waitForSelector("#county-borders");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `credits ${width}: too wide`);
    await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
    const axe = await page.evaluate(async () => globalThis.axe.run(document.querySelector("article"), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }));
    assert.deepEqual(axe.violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(" "))]), [], `credits ${width}`);
    if (out) await page.screenshot({ path: `${out}/credits-page-${width}.png`, fullPage: true }); await page.close(); }));
  // High contrast: all five dots of the journey stay visible.
  { const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, forcedColors: "active", reducedMotion: "reduce" }), page = await context.newPage(); await page.goto(base); await page.waitForSelector(".vm-map");
    const dots = await page.evaluate(() => [...document.querySelectorAll(".vm-journey li")].map((el) => getComputedStyle(el, "::before").backgroundColor === getComputedStyle(document.body).backgroundColor)); assert.deepEqual(dots, [false, false, false, false, false], "high contrast hides a dot"); await context.close(); }
  // The map's story, with motion, on a computer and on a phone slowed down six times.
  for (const [name, width, height, slow] of [["computer", 1440, 900, 1], ["phone", 390, 844, 6]]) {
    const context = await browser.newContext({ viewport: { width, height }, ...(out ? { recordVideo: { dir: `${out}/video-${name}`, size: { width, height } } } : {}) });
    const page = await context.newPage();
    await page.addInitScript(() => { globalThis.moved = 0; new PerformanceObserver((list) => { for (const e of list.getEntries()) globalThis.moved += e.value; }).observe({ type: "layout-shift", buffered: true }); });
    if (slow > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slow });
    await page.goto(base); await page.waitForSelector(".vm-map");
    const story = () => page.evaluate(() => document.querySelector(".vm").getAnimations({ subtree: true }).map((a) => a.effect.getComputedTiming().endTime / 1000).filter((end) => end > 0.001)); // the site turns motion off by making it 0.01 ms long
    if (name === "phone") {
      // Below the screen the story waits, and starts when it is seen.
      await page.setViewportSize({ width, height: 420 }); await page.reload(); await page.waitForSelector(".vm[data-waiting]", { state: "attached" });
      assert.deepEqual(await story(), [], "the story waits until the map is seen");
      await page.setViewportSize({ width, height }); await page.waitForSelector(".vm:not([data-waiting])");
      await page.locator(".vm").scrollIntoViewIfNeeded();
    }
    const ends = await story(), last = Math.max(...ends);
    assert.ok(ends.length >= 38 && last >= 4 && last <= 5.001, `${name}: the story lasts ${last} s`);
    const frames = page.evaluate(() => new Promise((done) => { const t = []; const tick = (now) => { t.push(now); if (now - t[0] < 4000) requestAnimationFrame(tick); else { const gaps = t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b); done({ perSecond: Math.round(1000 * gaps.length / (t.at(-1) - t[0])), slowest: Math.round(gaps.at(-1)), typical: Math.round(gaps[Math.floor(gaps.length * .95)]) }); } }; requestAnimationFrame(tick); }));
    if (out) for (const [i, wait] of [900, 900, 900, 1200].entries()) { await page.waitForTimeout(wait); await page.locator(".vm").screenshot({ path: `${out}/story-${name}-${i + 1}.png` }); }
    const speed = await frames; await page.waitForTimeout(3000);
    const moved = await page.evaluate(() => globalThis.moved);
    assert.ok(moved < 0.01, `${name}: the page moved ${moved}`);
    const end = await page.locator(".vm").screenshot(); await page.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual(await story(), [], "no motion when the visitor asked for none");
    const still = await page.locator(".vm").screenshot();
    if (out) { writeFileSync(`${out}/end-${name}.png`, end); writeFileSync(`${out}/still-${name}.png`, still); }
    // Edge smoothing may differ by a shade after a movement. A missing county, line or word may not.
    const change = await page.evaluate(async (pictures) => {
      const [a, b] = await Promise.all(pictures.map(async (src) => { const img = new Image(); img.src = src; await img.decode(); const c = new OffscreenCanvas(img.width, img.height).getContext("2d"); c.drawImage(img, 0, 0); return { size: `${img.width}x${img.height}`, data: c.getImageData(0, 0, img.width, img.height).data }; }));
      if (a.size !== b.size) return { share: 1, most: 255 };
      let count = 0, most = 0; for (let i = 0; i < a.data.length; i += 4) { const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2])); if (d > 32) count++; most = Math.max(most, d); }
      return { share: count / (a.data.length / 4), most };
    }, [end, still].map((png) => `data:image/png;base64,${png.toString("base64")}`));
    console.log(`end of the story on a ${name}: ${(change.share * 100).toFixed(3)}% of the picture differs, most ${change.most} of 255`);
    assert.ok(change.share < 0.0005, `${name}: the story must end on the finished picture`);
    console.log(`story on a ${name}: ${last.toFixed(1)} s, page movement ${moved}, frames ${JSON.stringify(speed)}`);
    await context.close();
  }
  console.log("Front page passed: light and dark, 6 widths, contrast, tap sizes, film shape, the map's story.");
} finally { await browser.close(); await server.close(); }
