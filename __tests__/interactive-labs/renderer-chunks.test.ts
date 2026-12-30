import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import { checkRendererChunks, measureRendererChunks, type RendererChunks } from "@/scripts/labs/renderer-chunks";
import { RENDERER_CHUNK_CEILINGS, rendererPackage } from "@/lib/interactive-labs/v2/production/budgets";
import { LAB_LOADERS } from "@/lib/interactive-labs/v2/labLoaders";
import { getInteractiveLabDefinition, interactiveLabDefinitions } from "@/lib/interactive-labs/v2/registry";
import { isThreeChunk } from "@/lib/interactive-labs/v2/review/rendererChunks";

const root = process.cwd();
const committed = JSON.parse(readFileSync(path.join(root, "lib/interactive-labs/v2/production/renderer-chunks.json"), "utf8")) as RendererChunks;

/** ThreeScene and its private modules, and the valley of the Control Room: the only files allowed to import `three` as a value. */
const THREE_MODULES = new Set([
  "components/interactive-labs/v2/ThreeScene.tsx",
  "components/interactive-labs/v2/threeEnvironment.ts",
  "components/interactive-labs/v2/threeFinish.ts",
  "components/interactive-labs/v2/threeSurfaces.ts",
  "components/interactive-labs/v2/threeSceneSync.ts",
  "components/interactive-labs/v2/controlRoom/valley.ts",
]);

/** Next serves pictures as files of their own. */
const PICTURES = { ".webp": "file" } as const;

describe("RX-005 A8: renderer chunk accounting", () => {
  it("pins three to an exact version and matches the measured record", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies.three).toMatch(/^\d+\.\d+\.\d+$/);
    expect(committed.three).toBe(pkg.dependencies.three);
  });

  it("does not let a renderer chunk grow more than 5% over the record (CI size gate)", async () => {
    const measured = await measureRendererChunks(root);
    expect(checkRendererChunks(measured, committed)).toEqual([]);
    // three is the bulk of the HIGH chunk and never part of the LOW chunk.
    expect(measured.chunks.threeRenderer.three!.storageBytes).toBeGreaterThan(400_000);
    expect(measured.chunks.webglPass.storageBytes).toBeLessThan(100_000);
  }, 120_000);

  it("keeps every recorded chunk under its reviewed absolute ceiling (cumulative growth gate)", () => {
    for (const [chunk, ceiling] of Object.entries(RENDERER_CHUNK_CEILINGS)) {
      const recorded = committed.chunks[chunk as keyof typeof RENDERER_CHUNK_CEILINGS];
      expect(recorded.storageBytes, `${chunk} stored`).toBeLessThanOrEqual(ceiling.storageBytes);
      expect(recorded.transferBytes, `${chunk} transfer`).toBeLessThanOrEqual(ceiling.transferBytes);
    }
  });

  it("rejects actual absolute overages even when relative growth is within tolerance", () => {
    const candidate = structuredClone(committed);
    candidate.chunks.webglPass.storageBytes = 72_001;
    expect(checkRendererChunks(candidate, committed)).toContain("webglPass storageBytes is 72001, above the reviewed absolute ceiling 72000.");
  });

  it("charges the three chunk to HIGH/STANDARD only", () => {
    expect(rendererPackage("HIGH").storageBytes).toBe(committed.chunks.threeRenderer.storageBytes + committed.chunks.webglPass.storageBytes);
    expect(rendererPackage("STANDARD")).toEqual(rendererPackage("HIGH"));
    expect(rendererPackage("LOW").storageBytes).toBe(committed.chunks.webglPass.storageBytes);
    expect(rendererPackage("FALLBACK_2D")).toEqual({ storageBytes: 0, transferBytes: 0 });
    expect(rendererPackage("HIGH").transferBytes).toBeLessThan(rendererPackage("HIGH").storageBytes);
  });
});

describe("RX-005 A8: three chunk detection for LOW/FALLBACK_2D captures", () => {
  const bundleOf = async (entry: string) => (await build({ absWorkingDir: root, entryPoints: [path.join(root, entry)], bundle: true, minify: true, write: false, format: "esm", platform: "browser", jsx: "automatic", logLevel: "silent", tsconfig: path.join(root, "tsconfig.json"), external: ["react", "react-dom", "react/jsx-runtime", "next", "next/*"] })).outputFiles[0].text;
  it("recognises a minified three.js chunk and never the LOW or 2D renderer", async () => {
    expect(isThreeChunk("/_next/static/chunks/8123.js", await bundleOf("components/interactive-labs/v2/ThreeScene.tsx"))).toBe(true);
    expect(isThreeChunk("/_next/static/chunks/8124.js", await bundleOf("components/interactive-labs/v2/WebGLScene.tsx"))).toBe(false);
    expect(isThreeChunk("/_next/static/chunks/8125.js", await bundleOf("components/interactive-labs/v2/Fallback2D.tsx"))).toBe(false);
  }, 120_000);
  it("recognises dev chunks by their module path", () => {
    expect(isThreeChunk("http://localhost:3000/_next/static/chunks/_app-pages-browser_node_modules_three_build_three_module_js.js", "")).toBe(true);
    expect(isThreeChunk("http://localhost:3000/_next/static/chunks/app/lab-review/page.js", "/***/ \"(app-pages-browser)/./node_modules/three/build/three.core.js\"")).toBe(true);
    expect(isThreeChunk("http://localhost:3000/_next/static/chunks/app/lab-review/page.js", "WebGLScene")).toBe(false);
  });
});

describe("RX-005 A8: import graph", () => {
  it("imports three as a value only in ThreeScene and its private modules", () => {
    const files = execFileSync("git", ["ls-files", "--", "*.ts", "*.tsx"], { cwd: root, encoding: "utf8" }).split("\n").filter((file) => file && !file.startsWith("__tests__/") && !file.includes("/node_modules/"));
    expect(files.length).toBeGreaterThan(500);
    const valueImport = /(^|\n)\s*import\s+(?!type\b)[^;]*?\bfrom\s+["']three(\/[^"']*)?["']|\bimport\(\s*["']three(\/[^"']*)?["']\s*\)|\brequire\(\s*["']three["']\s*\)/;
    const importers = files.filter((file) => valueImport.test(readFileSync(path.join(root, file), "utf8")));
    expect(importers.filter((file) => !THREE_MODULES.has(file))).toEqual([]);
    expect(importers.sort()).toEqual([...THREE_MODULES].sort());
    expect(valueImport.test('import type { Mesh } from "three";')).toBe(false);
  });

  it("keeps three out of the player's static import closure (only the dynamic ThreeScene chunk reaches it)", async () => {
    const result = await build({
      absWorkingDir: root, entryPoints: [path.join(root, "components/interactive-labs/v2/InteractiveLabPlayer.tsx")], bundle: true, splitting: true, format: "esm", outdir: path.join(root, ".tmp-import-graph"),
      write: false, metafile: true, platform: "browser", jsx: "automatic", logLevel: "silent", tsconfig: path.join(root, "tsconfig.json"),
      external: ["react", "react-dom", "react/jsx-runtime", "next", "next/*", "three"], loader: PICTURES,
    });
    const outputs = result.metafile.outputs;
    // By name: every part that is loaded later counts as an entry point too, and their order changes with each lab.
    const entry = Object.keys(outputs).find((file) => outputs[file].entryPoint?.endsWith("/InteractiveLabPlayer.tsx"));
    expect(entry).toBeDefined();
    const reached = new Set<string>(), queue = [entry!];
    let reachesThree = false;
    while (queue.length) {
      const file = queue.pop()!;
      if (reached.has(file)) continue;
      reached.add(file);
      for (const imported of outputs[file]?.imports ?? []) {
        if (imported.kind !== "import-statement") continue;
        if (imported.path === "three") reachesThree = true;
        else if (outputs[imported.path]) queue.push(imported.path);
      }
    }
    expect(reachesThree).toBe(false);
    // ...while the dynamically imported ThreeScene chunk does import three.
    expect(Object.values(outputs).some((output) => output.imports.some((imported) => imported.path === "three"))).toBe(true);
  }, 120_000);
});

/** Files that only a 3D picture asks for: the two renderers, the valley of the Control Room, the names beside a scan, and the shape of the scanned heart. Anything else that is loaded later counts for the flat picture too, so a new part is never missed. */
const ONLY_FOR_3D = /\/(ThreeScene\.tsx|WebGLScene\.tsx|controlRoom\/ValleyScene\.tsx|calloutOverlay\.tsx?|assets\/human-heart\/(high|standard|low)\.json)$/;
/** Loaded only for the labs that have work tools. */
const TOOLS = /\/LearningTools\.tsx$/;
/**
 * What one pupil downloads for one lab without 3D: the shared player, that lab's file group, and everything either of them
 * can ask for later. Until 28 December 2026 this summed every lab at once, because the player carried them all.
 */
async function labDownloads(root: string, sharedPrefix = "", labPrefix = "") {
  const dir = path.join(root, "components/interactive-labs/v2"), ids = Object.keys(LAB_LOADERS);
  const result = await build({
    stdin: { contents: `${sharedPrefix}export { InteractiveLabPlayer } from "./InteractiveLabPlayer";`, resolveDir: dir, sourcefile: "pupil-entry.tsx", loader: "tsx" },
    bundle: true, splitting: true, format: "esm", outdir: path.join(root, ".a19-out"), write: false, minify: true, metafile: true, platform: "browser", jsx: "automatic", tsconfig: path.join(root, "tsconfig.json"),
    external: ["react", "react-dom", "react/jsx-runtime", "next", "next/*", "three"], loader: PICTURES, logLevel: "silent",
    plugins: labPrefix ? [{ name: "helper-in-one-lab", setup(b) { b.onLoad({ filter: /definitions[\\/]circuit\.ts$/ }, ({ path: file }) => ({ contents: labPrefix + readFileSync(file, "utf8"), loader: "ts" })); } }] : [],
  });
  const outputs = result.metafile.outputs, entry = Object.keys(outputs).find((key) => outputs[key].entryPoint?.endsWith("pupil-entry.tsx"))!;
  const closure = (from: string, seen = new Set<string>()): Set<string> => {
    if (!seen.has(from)) { seen.add(from); for (const one of outputs[from].imports) if (one.kind === "import-statement" && outputs[one.path]) closure(one.path, seen); }
    return seen;
  };
  /** Follows files that are loaded later as well. `skip` names the ones this lab never asks for. */
  const everything = (from: string, skip: (entry: string) => boolean, seen = new Set<string>()): Set<string> => {
    if (!seen.has(from)) { seen.add(from); for (const one of outputs[from].imports) if (outputs[one.path] && (one.kind === "import-statement" || !skip(outputs[one.path].entryPoint ?? ""))) everything(one.path, skip, seen); }
    return seen;
  };
  const bytes = (files: Iterable<string>) => [...files].reduce((sum, key) => sum + outputs[key].bytes, 0);
  const sources = (files: Iterable<string>) => [...new Set([...files].flatMap((key) => Object.keys(outputs[key].inputs)))];
  const shared = closure(entry), loaders = readFileSync(path.join(root, "lib/interactive-labs/v2/labLoaders.ts"), "utf8");
  const ownLoaders = readFileSync(path.join(dir, "ownParts.ts"), "utf8");
  /** The output file that a list of loaders names for one lab. */
  const listed = (list: string, id: string) => {
    const file = new RegExp(`"${id}": \\(\\) => import\\("\\./([\\w/]+)"\\)`).exec(list)?.[1];
    return file && Object.keys(outputs).find((key) => new RegExp(`/${file}(/index)?\\.tsx?$`).test(outputs[key].entryPoint ?? ""));
  };
  // Only the registered files of the other labs are left out. Any other file that is asked for later counts, wherever it stands.
  const registered = ids.map((id) => [listed(loaders, id), listed(ownLoaders, id)].flatMap((key) => key ? [outputs[key].entryPoint!] : []));
  const labs = ids.map((id, i) => {
    const own = listed(loaders, id), others = new Set(registered.flat().filter((file) => !registered[i].includes(file)));
    const hasTools = !!getInteractiveLabDefinition(id)?.fidelity?.learningTools, seen = new Set<string>();
    const skip = (file: string) => ONLY_FOR_3D.test(file) || (!hasTools && TOOLS.test(file)) || others.has(file);
    if (own) { everything(entry, skip, seen); everything(own, skip, seen); }
    return { id, own, bytes: own ? bytes(seen) : Infinity, files: sources(seen) };
  });
  return { shared: bytes(shared), sharedSources: sources(shared), labs, lazy: Object.keys(outputs).filter((key) => !shared.has(key)) };
}
const LIMIT = 300 * 1024;
/** The shared player was 128,075 bytes on 28 December 2026 and 132,376 on 29 December, with the phone layout, the version check on saving and the lever's placed parts. This is about 2% more, so text cannot creep back in unnoticed. */
const SHARED_LIMIT = 135_000;

describe("RX-005 A19: one lab's 2D first-load set", () => {
  it("stays within the 300 KB FALLBACK_2D package limit for every lab in turn (shared player + that lab; WebGL renderers lazy)", async () => {
    const { labs, lazy } = await labDownloads(root);
    expect(labs.map((lab) => lab.id).sort()).toEqual(Object.keys(interactiveLabDefinitions).sort());
    expect(labs.filter((lab) => !lab.own || lab.bytes > LIMIT)).toEqual([]);
    expect(lazy.some((key) => key.includes("ThreeScene"))).toBe(true);
    expect(lazy.some((key) => key.includes("WebGLScene"))).toBe(true);
  }, 120_000);
  it("carries no lab in the shared player, and keeps that player near its present size", async () => {
    const { shared, sharedSources } = await labDownloads(root);
    expect(sharedSources.filter((file) => /v2\/(definitions\/|registry)/.test(file))).toEqual([]);
    expect(shared).toBeLessThanOrEqual(SHARED_LIMIT);
  }, 120_000);
  it("counts a file that a lab asks for later, unless only a 3D picture needs it", async () => {
    const { labs: usual } = await labDownloads(root), { labs } = await labDownloads(root, `const later = () => import("@/lib/interactive-labs/v2/registry"); export { later }; `);
    // The registry holds every lab, so each opening grows by far more than any single lab.
    labs.forEach((lab, i) => expect(lab.bytes - usual[i].bytes, lab.id).toBeGreaterThan(50_000));
  }, 120_000);
  it("counts a helper in the labs' own folder that one lab asks for later, for that lab only", async () => {
    const { labs: usual } = await labDownloads(root), { labs } = await labDownloads(root, "", 'export const later = () => import("./hydropowerModel"); ');
    labs.forEach((lab, i) => lab.id === "fixture-simple-circuit" ? expect(lab.bytes - usual[i].bytes).toBeGreaterThan(1_000) : expect(Math.abs(lab.bytes - usual[i].bytes), lab.id).toBeLessThan(500));
  }, 120_000);
  it("counts the Control Room's own panel for its lab, and for no other", async () => {
    const { labs, shared } = await labDownloads(root);
    if (process.env.LAB_SIZES) writeFileSync(process.env.LAB_SIZES, JSON.stringify([shared, labs.map((lab) => [lab.id, lab.bytes])]));
    expect(labs.find((lab) => lab.id === "mount-coffee-hydropower")!.files.some((file) => file.endsWith("controlRoom/ControlRoom.tsx"))).toBe(true);
    expect(labs.filter((lab) => lab.files.some((file) => file.includes("/controlRoom/"))).map((lab) => lab.id)).toEqual(["mount-coffee-hydropower"]);
  }, 120_000);
  it("notices one lab that is put into the shared player", async () => {
    const { shared, sharedSources } = await labDownloads(root, 'export { hydropowerDefinition } from "@/lib/interactive-labs/v2/definitions/hydropower"; ');
    expect(sharedSources.some((file) => file.endsWith("definitions/hydropower.ts"))).toBe(true);
    expect(shared).toBeGreaterThan(SHARED_LIMIT);
  }, 120_000);
});
