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
try {
  for (const mode of ["light", "dark"]) await Promise.all([[1280, 800], [768, 1024], [390, 844], [320, 640]].map(async ([width, height]) => {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
    const page = await context.newPage(), errors = [], asked = [], at = `${mode} ${width}`;
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => { if (!request.url().startsWith(base) && !request.url().startsWith("data:")) asked.push(request.url()); });
    if (!realFilm) await page.route(/youtube/, (route) => route.fulfill({ contentType: "text/html", body: "<body style='background:#345'>film</body>" }));
    await page.goto(`${base}/?mode=${mode}`); await page.waitForSelector("h1");
    const look = () => page.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, tall: document.documentElement.scrollHeight,
      ministry: [...document.querySelectorAll("a[href='/moe/login']")].filter((el) => el.getBoundingClientRect().width > 0).length,
      overlap: [...document.querySelectorAll("header > *")].filter((el) => el.offsetWidth).some((el, i, all) => i > 0 && all[i - 1].getBoundingClientRect().left + all[i - 1].scrollWidth > el.getBoundingClientRect().left),
      small: [...document.querySelectorAll("header a, header button, main a, main button, main input")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.width < 44 || r.height < 44); }).map((el) => el.textContent) }));
    const seen = await look();
    assert.deepEqual([seen.wide, seen.small, seen.overlap, seen.ministry], [false, [], false, 1], at);
    assert.deepEqual(asked.filter((url) => /youtube|ytimg/.test(url)), [], `${at}: the film must not load by itself`);
    await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
    const axe = await page.evaluate(async () => globalThis.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } }));
    assert.deepEqual(axe.violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(" "))]), [], at);
    if (out) await page.screenshot({ path: `${out}/front-${mode}-${width}.png`, fullPage: true });
    await page.locator(".fp-film button").focus(); await page.keyboard.press("Enter");
    await page.waitForSelector("iframe");
    const film = await page.locator("iframe").evaluate((el) => { const r = el.getBoundingClientRect(); return { shape: r.width / r.height, height: r.height, width: r.width, left: r.left, right: innerWidth - r.right, screen: innerHeight }; });
    assert.ok(Math.abs(film.shape - 4 / 3) < 0.02 && film.height <= film.screen && film.left >= 0 && film.right >= 0, `${at}: ${JSON.stringify(film)}`);
    assert.equal((await look()).wide, false, `${at}: playing`);
    if (out && mode === "light") { if (realFilm) await page.waitForTimeout(6000); await page.locator(".fp-film").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${out}/film-${width}.png` }); }
    console.log(at, `${seen.tall}px tall; film ${Math.round(film.width)} x ${Math.round(film.height)}`);
    assert.deepEqual(errors, [], at);
    await context.close();
  }));
  console.log("Front page passed: light and dark, 4 widths, contrast, tap sizes, film shape.");
} finally { await browser.close(); await server.close(); }
