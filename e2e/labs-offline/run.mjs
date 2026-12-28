// A lab a pupil has opened must open again with no connection. Real browser, the app's real service worker and player,
// and a server that is really stopped. Run: node e2e/labs-offline/run.mjs [port]
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { build } from "esbuild";
import { chromium } from "@playwright/test";

const root = process.cwd(), port = Number(process.argv[2] ?? 3299), base = `http://127.0.0.1:${port}`, CHUNKS = "/_next/static/chunks/";
const bundle = await build({
  stdin: { resolveDir: root, loader: "tsx", sourcefile: "lab-page.tsx", contents: `
    import { createRoot } from "react-dom/client";
    import { InteractiveLabPlayer } from "@/components/interactive-labs/v2/InteractiveLabPlayer";
    createRoot(document.getElementById("app")!).render(<InteractiveLabPlayer labId={location.pathname.split("/").pop()} internalPreview override={new URLSearchParams(location.search).get("picture") ?? "FALLBACK_2D"} />);` },
  bundle: true, splitting: true, format: "esm", outdir: "out", write: false, minify: true, platform: "browser", jsx: "automatic", chunkNames: "[name]-[hash]", entryNames: "page", assetNames: "[name]-[hash]", publicPath: CHUNKS, loader: { ".webp": "file" },
  tsconfig: path.join(root, "tsconfig.json"), define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error",
});
const files = new Map(bundle.outputFiles.map((file) => [CHUNKS + path.basename(file.path), file.contents]));
const TYPES = { ".js": "text/javascript", ".html": "text/html", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".css": "text/css", ".webp": "image/webp", ".woff2": "font/woff2" };
let refused = null, asked = [];
const answer = (req, res) => {
  const { pathname } = new URL(req.url, base); asked.push(pathname);
  if (refused?.test(pathname)) return res.writeHead(503).end();
  const html = (body) => res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta name="viewport" content="width=device-width">${body}`);
  if (files.has(pathname)) return res.writeHead(200, { "content-type": TYPES[path.extname(pathname)] }).end(files.get(pathname));
  if (pathname.startsWith("/student/labs/")) return html(`<div id="app"></div><script type="module" src="${CHUNKS}page.js"></script>`);
  const file = path.join(root, "public", pathname);
  if (pathname !== "/" && file.startsWith(path.join(root, "public")) && existsSync(file)) return res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  if (pathname === "/" || pathname === "/offline") return html("<h1>You are offline</h1>");
  res.writeHead(404).end();
};
let server; const start = () => new Promise((done) => { server = http.createServer(answer).listen(port, "127.0.0.1", done); });
const stop = () => new Promise((done) => { server.close(done); server.closeAllConnections(); });

await start();
const browser = await chromium.launch({ args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
try {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(), errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/offline`);
  await page.evaluate(async () => { await navigator.serviceWorker.register("/sw.js"); await navigator.serviceWorker.ready; });
  await page.reload(); await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await page.evaluate(async () => { navigator.serviceWorker.controller.postMessage({ type: "SET_ACTIVE_PARTITION", key: "u:e2e|s:e2e|d:e2e" }); await new Promise((done) => setTimeout(done, 400)); });

  const LABS = [["fixture-simple-circuit", "Simple circuit", "circuit-", "ControlRoom-"], ["mount-coffee-hydropower", "Mount Coffee Control Room", "ControlRoom-", "circuit-", "Yes, enough"]];
  const opens = async (id, title, first = "Start exploring") => {
    await page.goto(`${base}/student/labs/${id}`); await page.getByRole("heading", { name: title }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: first }).click(); await page.locator("[data-lab-active-profile]").waitFor();
  };
  for (const [id, title, own, other, first] of LABS) {
    asked = []; await opens(id, title, first);
    const got = asked.filter((one) => one.startsWith(CHUNKS)).map((one) => one.slice(CHUNKS.length));
    assert.ok(got.some((one) => one.startsWith(own)), `${id} loads its own file`); assert.ok(!got.some((one) => one.startsWith(other)), `${id} does not load ${other}`);
    console.log("PASS online", id, `${got.length} new files`);
  }
  // The valley brings its pictures as files of their own. They must be on the device too.
  const valley = async () => { await page.goto(`${base}/student/labs/mount-coffee-hydropower?picture=STANDARD`); await page.locator("[data-lab-scene-ready]").waitFor({ timeout: 60_000 }); await page.waitForTimeout(1500); };
  asked = []; await valley(); const pictures = asked.filter((one) => one.endsWith(".webp")).length; assert.ok(pictures >= 20, `${pictures} pictures`); console.log("PASS online valley", `${pictures} pictures`);
  await stop();
  asked = []; await valley(); assert.equal(await page.locator("[data-lab-active-profile]").first().getAttribute("data-lab-active-profile"), "STANDARD"); assert.equal(asked.length, 0); console.log("PASS no connection, valley");
  for (const [id, title, , , first] of LABS) { asked = []; await opens(id, title, first); assert.equal(asked.length, 0); console.log("PASS no connection", id); }
  await page.goto(`${base}/student/labs/g4-solid-figures`); assert.match(await page.locator("body").innerText(), /offline|connection/i); console.log("PASS a lab never opened shows the offline page");

  await start(); refused = /\/solids-/;
  await page.goto(`${base}/student/labs/g4-solid-figures`); await page.getByRole("alert").getByText("This lab is not available.").waitFor({ timeout: 10_000 });
  refused = null; await page.getByRole("button", { name: "Try again" }).click(); await page.getByRole("button", { name: "Start exploring" }).waitFor({ timeout: 10_000 });
  console.log("PASS a failed file says so, and Try again opens the lab");
  await page.goto(`${base}/student/labs/no-such-lab`); await page.getByText("This lab is not available.").waitFor(); console.log("PASS an unknown lab");
  assert.deepEqual(errors, []);
  console.log("ALL PASS");
} finally { await browser.close(); await stop().catch(() => undefined); }
