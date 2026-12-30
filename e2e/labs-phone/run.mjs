/**
 * Labs held in the hand: while a pupil changes a control, the picture and the readings must stay in sight.
 * node e2e/labs-phone/run.mjs [port]. LABS=id,id picks labs, SIZES=390x844 picks screens, OUT=dir keeps pictures, LOOK=1 only measures.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";

process.env.HARNESS_PORT = process.argv[2] ?? process.env.HARNESS_PORT ?? "3301";
const server = await createServer({ configFile: "e2e/product-design-v2/vite.config.ts", server: { strictPort: true } });
await server.listen();
const base = `http://127.0.0.1:${server.config.server.port}`, out = process.env.OUT, look = process.env.LOOK === "1";
const labs = (process.env.LABS ?? "g4-solid-figures,fixture-simple-circuit,mount-coffee-hydropower,g9-human-heart").split(",");
const sizes = (process.env.SIZES ?? "320x640,390x844,768x1024,640x320,844x390").split(",");
/** A lab with its own panel has no sheet: the picture stays at the top or at the side while the page scrolls under it. Every control is brought into view, and then the picture must still be in sight. */
const OWN = "[data-control-room]";
async function ownPanel(page, at) {
  const measure = () => page.evaluate(() => {
    const scene = document.querySelector(".cr-scene"), wrong = [], small = [], aid = document.querySelector("[aria-label='Student accessibility controls'] button");
    const reach = (x, y) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null;
    const share = () => { const r = scene.getBoundingClientRect(); let seen = 0; for (let x = 1; x < 12; x++) for (let y = 1; y < 12; y++) if (scene.contains(reach(r.left + r.width * x / 12, r.top + r.height * y / 12))) seen++; return Math.round(seen / 1.21); };
    for (const list of document.querySelectorAll("#lab-controls details")) list.open = true;
    let least = 100, tall = scene.getBoundingClientRect().height;
    const controls = [...document.querySelectorAll("#lab-controls :is(button, input, select, summary)")].filter((el) => el.getClientRects().length);
    for (const el of controls) {
      const name = el.getAttribute("aria-label") ?? el.textContent.trim().slice(0, 40);
      const free = () => { const r = el.getBoundingClientRect(), a = aid.getBoundingClientRect(), to = r.top < a.bottom && r.bottom > a.top && a.left > r.left && a.left < r.right ? a.left : r.right; return to - r.left >= Math.min(44, r.width) && [0.1, 0.5, 0.9].every((part) => { const hit = reach(r.left + (to - r.left) * part, r.top + r.height / 2); return !!hit && el.contains(hit); }); };
      if (!["center", "nearest", "end", "start"].some((block) => { el.scrollIntoView({ block, behavior: "instant" }); return free() && share() >= 90; })) wrong.push(`${name} (${free() ? "" : "not free, "}picture ${share()}%)`);
      least = Math.min(least, share());
      const r = el.getBoundingClientRect(); if (r.width < 44 || r.height < 44) small.push(`${name} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    // No name of a control is broken inside a word. Only a word longer than its whole line may be, and it gets a hyphen.
    const broken = [...document.querySelectorAll("#lab-controls .cr-row > :first-child")].filter((el) => { const text = el.firstChild, range = document.createRange(); let at = 0; return text?.nodeType === 3 && text.data.split(" ").some((word) => { range.setStart(text, at); range.setEnd(text, at + word.length); at += word.length + 1; const rects = [...range.getClientRects()]; return new Set(rects.map((r) => Math.round(r.top))).size > 1 && rects.reduce((sum, r) => sum + r.width, 0) <= el.getBoundingClientRect().width; }); }).map((el) => el.firstChild.data);
    return { broken, controls: controls.length, stage: Math.round(tall), room: Math.round(innerHeight - tall), least, wrong, small, wide: document.documentElement.scrollWidth > innerWidth, aidSeen: aid.contains(reach(aid.getBoundingClientRect().left + aid.offsetWidth / 2, aid.getBoundingClientRect().top + aid.offsetHeight / 2)) };
  });
  const judge = (seen, when) => {
    console.log(at, when, JSON.stringify(seen));
    if (!seen.controls) faults.push(`${at} ${when}: no control was found`);
    if (seen.wrong.length) faults.push(`${at} ${when}: cannot be used with the picture in sight: ${seen.wrong.join(", ")}`);
    if (seen.small.length) faults.push(`${at} ${when}: smaller than a finger: ${seen.small.join(", ")}`);
    if (seen.broken.length) faults.push(`${at} ${when}: broken inside a word: ${seen.broken.join(", ")}`);
    if (seen.stage < 120) faults.push(`${at} ${when}: the picture is ${seen.stage}px high`);
    if (seen.wide) faults.push(`${at} ${when}: wider than the screen`);
    if (!seen.aidSeen) faults.push(`${at} ${when}: the accessibility button cannot be reached`);
  };
  page.setDefaultTimeout(12_000);
  // In the full picture the pupil chooses a view with buttons that lie in it. All of them must be inside it and take a touch.
  await page.locator(".cr-tools select").selectOption({ label: "Good picture" }); await page.locator(".cr-views button").first().waitFor({ timeout: 25_000 });
  const cut = await page.evaluate(() => { const scene = document.querySelector(".cr-scene"); scene.scrollIntoView({ block: "start", behavior: "instant" }); const area = scene.getBoundingClientRect(); return [...document.querySelectorAll(".cr-views button")].filter((el) => { const r = el.getBoundingClientRect(); return r.left < area.left || r.right > area.right + 1 || !el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }).map((el) => el.textContent); });
  if (cut.length) faults.push(`${at}: a view that is cut off: ${cut.join(", ")}`);
  if (out) await page.screenshot({ path: `${out}/${at.replace(/[ %]+/g, "-")}-views.png` });
  await page.locator(".cr-tools select").selectOption({ label: "Simple picture" }); await page.waitForTimeout(1500);
  judge(await measure(), "plan");
  // The hospital by touch and the markets by keyboard: both must change the plan.
  const hospital = page.getByRole("button", { name: "Hospital", exact: true }), more = page.getByRole("button", { name: "More markets" }), markets = page.getByRole("group", { name: "markets" }).locator("output");
  const was = [await hospital.getAttribute("aria-pressed"), await markets.textContent()];
  await hospital.scrollIntoViewIfNeeded(); await hospital.tap(); await more.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(400);
  if ((await hospital.getAttribute("aria-pressed")) === was[0]) faults.push(`${at}: Hospital does nothing by touch`);
  if ((await markets.textContent()) === was[1]) faults.push(`${at}: More markets does nothing by keyboard`);
  if (out) await page.screenshot({ path: `${out}/${at.replace(/[ %]+/g, "-")}-plan.png` });
  // The months are run, and the result must be readable beside or under the picture too.
  await page.getByRole("group", { name: /Will your plan cover/ }).getByRole("button").first().tap(); await page.getByRole("button", { name: /^Run / }).tap();
  await page.locator("#lab-controls .cr-go").waitFor({ timeout: 15_000 }); await page.waitForTimeout(600);
  judge(await measure(), "result");
  if (out) await page.screenshot({ path: `${out}/${at.replace(/[ %]+/g, "-")}-result.png` });
}
const browser = await chromium.launch({ args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const faults = [];
try {
  // The first page waits while the server prepares the changed files. It is opened here, so that wait is not counted as a fault of a lab.
  { const first = await browser.newPage(); await first.goto(`${base}/student/labs/${labs[0]}?showcase=${labs[0]}&grade=9`, { waitUntil: "commit", timeout: 180_000 }); await first.getByRole("button", { name: "Start exploring" }).or(first.locator(OWN)).first().waitFor({ timeout: 180_000 }); await first.close(); }
  for (const lab of labs) for (const size of sizes) for (const text of process.env.TEXT ? process.env.TEXT.split(",").map(Number) : [1]) {
    const [width, height] = size.split("x").map(Number), at = `${lab} ${size}${text > 1 ? ` text ${text * 100}%` : ""}`;
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: "reduce" });
    await context.route("**/api/**", (route) => route.fulfill({ json: {} }));
    // Set on every load: a page that loads again would lose a style that was added once, and normal text would be measured as large text.
    if (text > 1) await context.addInitScript((size) => { const set = () => document.documentElement?.style.setProperty("font-size", size, "important"); set(); document.addEventListener("DOMContentLoaded", set); }, `${text * 100}%`);
    const page = await context.newPage();
    page.on("pageerror", (error) => faults.push(`${at}: ${error.message.slice(0, 200)}`));
    try {
      await page.goto(`${base}/student/labs/${lab}?showcase=${lab}&grade=9&aids=1`, { waitUntil: "commit", timeout: 90_000 });
      const start = page.getByRole("button", { name: "Start exploring" }); await start.or(page.locator(OWN)).first().waitFor({ timeout: 60_000 });
      if (await page.locator(OWN).count()) {
        const letters = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize)); if (letters !== 16 * text) faults.push(`${at}: the text is ${letters} px and not ${16 * text} px, so this was not measured`);
        await ownPanel(page, at); await context.close(); continue;
      }
      await start.click({ timeout: 60_000 });
      const player = page.locator("[data-lab-active-profile]").first();
      await player.waitFor();
      await page.locator("#profile").selectOption("LOW");
      await page.waitForTimeout(1500);
      const handle = page.locator("button[aria-controls=lab-sheet-body]"), sheet = (await handle.count()) > 0;
      for (const snap of sheet ? ["half", "full"] : ["side"]) {
        if (sheet) { await handle.click(); await page.waitForTimeout(900); }
        const letters = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
        if (letters !== 16 * text) faults.push(`${at} ${snap}: the text is ${letters} px and not ${16 * text} px, so this was not measured`);
        // The first control of the panel is changed the way a pupil does it: it is brought into view, then used.
        const sliders = page.locator("#lab-controls input[type=range]"), control = ((await sliders.count()) ? sliders : page.locator("#lab-controls button[aria-pressed]")).first(), usable = await control.count();
        if (usable) {
          await control.scrollIntoViewIfNeeded();
          if ((await control.getAttribute("type")) === "range") { await control.focus(); await page.keyboard.press("ArrowRight"); } else await control.click({ timeout: 8_000 });
          await page.waitForTimeout(700);
        }
        const seen = await page.evaluate(() => {
          const box = (el) => { const r = el?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height } : null; };
          const scene = document.querySelector("[data-lab-renderer]") ?? document.querySelector("svg[role=group]");
          const stage = box(scene), panel = box(document.querySelector("#lab-controls"));
          // Points on a grid over the picture: which of them would a finger reach, that is, which are really seen?
          let shown = 0, points = 0;
          for (let x = 1; x < 12; x++) for (let y = 1; y < 12; y++) {
            points++;
            const px = stage.left + (stage.right - stage.left) * x / 12, py = stage.top + stage.height * y / 12;
            if (px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) continue;
            const hit = document.elementFromPoint(px, py);
            if (hit && !hit.closest("#lab-controls, header, nav")) shown++;
          }
          const visible = (el) => { const r = el.getBoundingClientRect(); const hit = r.width && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && (el.contains(hit) || hit.contains(el)); };
          const readings = [...document.querySelectorAll("[data-lab-readings] b, [data-lab-hud-quantity] dd")];
          const names = [...new Set(readings.map((el) => (el.closest("[data-lab-hud-quantity]")?.querySelector("dt") ?? el.parentElement.firstChild).textContent.trim()))];
          const lost = names.filter((name) => !readings.some((el) => (el.closest("[data-lab-hud-quantity]")?.querySelector("dt") ?? el.parentElement.firstChild).textContent.trim() === name && visible(el)));
          const body = document.querySelector("#lab-sheet-body") ?? document.querySelector("#lab-controls");
          // Every part of the scene that is touched must be on top at its middle and near its edges, and its name must fit.
          const covered = [...document.querySelectorAll("[data-lab-hit-proxy]")].filter((el) => { const r = el.getBoundingClientRect(); return [[.5, .5], [.2, .5], [.8, .5], [.5, .2], [.5, .8]].some(([x, y]) => { const hit = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return !hit || !el.contains(hit); }); }).map((el) => el.getAttribute("aria-label"));
          for (const ring of document.querySelectorAll(".lab-control-affordance")) { const r = ring.getBoundingClientRect(), hit = r.width && getComputedStyle(ring).opacity !== "0" && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (hit && hit.closest("[data-lab-scene-button]")) covered.push("a ring"); }
          // The floating accessibility button lies over no part of the scene and none of its buttons, and can itself be reached.
          const aid = document.querySelector("[aria-label='Student accessibility controls'] button"), a = aid.getBoundingClientRect();
          for (const el of document.querySelectorAll("[data-lab-hit-proxy], [data-lab-scene-button] button")) { const r = el.getBoundingClientRect(); if (r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top) covered.push(`${el.textContent} (accessibility button)`); }
          // Nor over a reading that is in sight in the panel, even in part.
          for (const el of document.querySelectorAll("[data-lab-readings] > span")) { const area = el.closest("[data-lab-sheet-peek]")?.getBoundingClientRect(); for (const r of el.getClientRects()) if (r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top && (!area || (r.bottom > area.top && r.top < area.bottom && area.bottom > a.top))) { covered.push(`${el.textContent} (accessibility button)`); break; } }
          const aidSeen = aid.contains(document.elementFromPoint(a.left + a.width / 2, a.top + a.height / 2));
          const targets = document.querySelectorAll("[data-lab-hit-proxy]").length;
          return { covered, targets, aidSeen, shown: Math.round(shown / points * 100), stage: Math.round(stage.height), panel: Math.round(panel.height), body: Math.round(body.clientHeight), lost, wide: document.documentElement.scrollWidth > innerWidth,
            // The panel scrolls by itself, so the page does not grow with it. It may only scroll up and down.
            sideways: body.scrollWidth > body.clientWidth + 1 ? [...body.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().left + Math.max(el.offsetWidth ?? 0, el.scrollWidth) + body.scrollLeft > body.getBoundingClientRect().left + body.clientWidth + 1).slice(-3).map((el) => `${el.tagName} ${el.textContent.trim().slice(0, 30)} ${el.offsetWidth}/${el.scrollWidth} of ${body.clientWidth}`) : [] };
        });
        console.log(at, snap, usable ? "" : "(no control)", JSON.stringify(seen));
        if (seen.shown < 90) faults.push(`${at} ${snap}: only ${seen.shown}% of the picture is in sight`);
        if (seen.covered.length) faults.push(`${at} ${snap}: something lies over ${seen.covered.join(", ")}`);
        if (seen.stage < 120) faults.push(`${at} ${snap}: the picture is ${seen.stage}px high`);
        // With large text the readings may scroll inside their own small area. They must still be reachable.
        if (text > 1) seen.lost = await page.evaluate((names) => names.filter((name) => ![...document.querySelectorAll("[data-lab-readings] b")].some((el) => {
          if (el.parentElement.firstChild.textContent.trim() !== name) return false;
          el.scrollIntoView({ block: "nearest" }); const r = el.getClientRects()[0]; return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        })), seen.lost);
        if (seen.lost.length) faults.push(`${at} ${snap}: out of sight: ${seen.lost.join(", ")}`);
        if (seen.body < 88) faults.push(`${at} ${snap}: only ${seen.body}px left for the controls`);
        if (seen.sideways.length) faults.push(`${at} ${snap}: the panel is wider than the screen: ${seen.sideways.join(", ")}`);
        if (seen.wide) faults.push(`${at} ${snap}: wider than the screen`);
        // Nothing may be cut off: the last button of the panel can still be brought under a finger, and by keyboard.
        const last = page.locator("#lab-controls button").last(); await last.focus(); await last.scrollIntoViewIfNeeded();
        const reached = await last.evaluate((el) => { const r = el.getBoundingClientRect(); return el === document.activeElement && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
        if (!reached) faults.push(`${at} ${snap}: the last button cannot be reached`);
        // The accessibility button floats over the panel. Every control under it must come free when the panel is scrolled, also in the
        // folded lists, which are opened for this. Free means: a part of at least 44 px wide (or the whole control) takes the touch.
        const held = await page.evaluate(() => {
          const panel = document.querySelector("#lab-controls"), folded = [...panel.querySelectorAll("details:not([open])")], places = [document.scrollingElement, panel, ...panel.querySelectorAll("*")].filter((el) => el.scrollHeight > el.clientHeight).map((el) => [el, el.scrollTop]);
          for (const list of folded) list.open = true;
          const free = (el) => { const r = el.getBoundingClientRect(), a = document.querySelector("[aria-label='Student accessibility controls'] button").getBoundingClientRect(), y = r.top + r.height / 2;
            const beside = r.top < a.bottom && r.bottom > a.top ? [[r.left, Math.min(r.right, a.left)], [Math.max(r.left, a.right), r.right]] : [[r.left, r.right]];
            return beside.some(([from, to]) => to - from >= Math.min(44, r.width) && [0.1, 0.5, 0.9].every((part) => { const hit = document.elementFromPoint(from + (to - from) * part, y); return !!hit && (el.contains(hit) || hit.closest("label")?.contains(el)); })); };
          const names = [...panel.querySelectorAll("#lab-sheet-body button, #lab-sheet-body input, #lab-sheet-body select, #lab-sheet-body summary, :scope:not([data-lab-sheet]) :is(button, input, select, summary)")].filter((el) => el.getClientRects().length && !el.disabled && ![0, 1, 2, 3, 4, 5, 6].some((step) => {
            if (step < 4) el.scrollIntoView({ block: ["nearest", "center", "start", "end"][step], behavior: "instant" });
            else { let box = el.parentElement; while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement; if (box) box.scrollTop = step === 4 ? 0 : step === 5 ? box.scrollHeight : box.scrollTop - 140; }
            return free(el);
          })).map((el) => el.getAttribute("aria-label") ?? (el.textContent.trim().slice(0, 40) || el.id || el.tagName));
          for (const list of folded) list.open = false;
          for (const [el, top] of places) el.scrollTop = top;
          return names;
        });
        if (held.length) faults.push(`${at} ${snap}: stays under the accessibility button or out of reach: ${held.join(", ")}`);
        if (!seen.aidSeen) faults.push(`${at} ${snap}: the accessibility button cannot be reached`);
        // The same parts work by touch and by keyboard while the panel is open.
        for (const way of ["touch", "keyboard"]) {
          const free = page.locator("[data-lab-hit-proxy][aria-pressed][aria-disabled=false]"); if (!(await free.count())) break;
          const part = page.locator(`[data-lab-hit-proxy="${await free.first().getAttribute("data-lab-hit-proxy")}"]`);
          const before = await part.getAttribute("aria-pressed"), name = await part.getAttribute("aria-label");
          const press = async () => { if (way === "touch") { const r = await part.boundingBox(); await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); } else { await part.focus(); await page.keyboard.press("Enter"); } await page.waitForTimeout(900); };
          // Some parts ask "Confirm?" first. The second press must then change the lab.
          await press(); if ((await part.getAttribute("aria-label")).startsWith("Confirm?")) await press();
          if ((await part.getAttribute("aria-pressed")) === before) faults.push(`${at} ${snap}: ${name} does nothing by ${way}`);
        }
        if (usable) await control.scrollIntoViewIfNeeded();
        if (out) await page.screenshot({ path: `${out}/${lab}-${size}${text > 1 ? `-text${text}` : ""}-${snap}.png` });
      }
    } catch (error) { faults.push(`${at}: ${String(error).slice(0, 220)}`); }
    await context.close();
  }
} finally { await browser.close(); await server.close(); }
console.log(faults.length ? `\n${faults.length} faults\n${faults.join("\n")}` : "\nLabs on a phone passed.");
if (!look) assert.equal(faults.length, 0);
