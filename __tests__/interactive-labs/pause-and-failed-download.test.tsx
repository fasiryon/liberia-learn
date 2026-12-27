// @vitest-environment jsdom
// Pause: one button stops the movement in every lab without changing the graphics level.
// Failed download: a scanned shape is tried twice, then the lab steps down to the next lighter view.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const seen = vi.hoisted(() => ({ still: [] as boolean[], tries: [] as string[], failing: [] as string[], systemStill: false }));
const scene = vi.hoisted(() => (name: string) => async () => {
  const React = await import("react");
  return (props: { reducedMotion: boolean; onReady?: () => void }) => { seen.still.push(props.reducedMotion); React.useEffect(() => { props.onReady?.(); }, []); return React.createElement("div", { "data-scene": name }); };
});
vi.mock("@/components/interactive-labs/v2/ThreeScene", async () => ({ ThreeScene: await scene("three")() }));
vi.mock("@/components/interactive-labs/v2/WebGLScene", async () => ({ WebGLScene: await scene("low")() }));
vi.mock("@/lib/interactive-labs/v2/fidelity/geometry/scans", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interactive-labs/v2/fidelity/geometry/scans")>();
  return { ...actual, isScanLoaded: (_: string, detail: string) => !seen.failing.includes(detail), loadScan: async (_: string, detail: string) => { seen.tries.push(detail); throw new Error("offline"); } };
});
vi.mock("@/lib/interactive-labs/v2/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interactive-labs/v2/registry")>();
  return { ...actual, getInteractiveLabDefinition: (id: string) => { const definition = actual.getInteractiveLabDefinition(id); return definition && { ...definition, reviewState: "APPROVED", approvalState: "APPROVED" }; } };
});
const { InteractiveLabPlayer } = await import("@/components/interactive-labs/v2/InteractiveLabPlayer");
await import("@/components/interactive-labs/v2/calloutOverlay");
const { extensions } = await import("@/lib/interactive-labs/v2/fidelity/extensions");
const { heartG9Definition } = await import("@/lib/interactive-labs/v2/definitions/heart");

let host: HTMLDivElement, root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((query: string) => ({ matches: query.includes("min-width") || (query.includes("reduced-motion") && seen.systemStill), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
  Object.assign(window, { WebGLRenderingContext: function WebGLRenderingContext() {}, WebGL2RenderingContext: function WebGL2RenderingContext() {} });
  extensions.overlay ??= (() => ({})) as never;
});
beforeEach(() => { seen.still = []; seen.tries = []; seen.failing = []; seen.systemStill = false; vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear(); vi.restoreAllMocks(); });

const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === text);
const settle = async (ms: number) => { for (let t = 0; t < ms; t += 50) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); }); };
const profile = () => host.querySelector("[data-lab-active-profile]")?.getAttribute("data-lab-active-profile");
async function open(override: "HIGH" | "LOW", ms = 200) {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  act(() => root.render(<InteractiveLabPlayer labId={heartG9Definition.id} override={override} />));
  act(() => button("Start exploring")!.click());
  await settle(ms);
}

describe("Pause", () => {
  it.each(["HIGH", "LOW"] as const)("stops and restarts the movement at %s and keeps the graphics level", async (level) => {
    await open(level);
    expect(seen.still.at(-1)).toBe(false);
    act(() => button("Pause")!.click());
    expect(seen.still.at(-1)).toBe(true); expect(profile()).toBe(level);
    act(() => button("Play")!.click());
    expect(seen.still.at(-1)).toBe(false); expect(button("Pause")).toBeDefined();
  });
  it("is not offered when the device already asks for less movement", async () => {
    seen.systemStill = true; await open("LOW");
    expect(seen.still.at(-1)).toBe(true); expect(button("Pause")).toBeUndefined(); expect(button("Play")).toBeUndefined();
  });
});

describe("a heart file that cannot be downloaded", () => {
  it("is tried twice, then the lighter 3D view opens", async () => {
    seen.failing = ["HIGH", "STANDARD"]; await open("HIGH", 700);
    expect(seen.tries.filter((detail) => detail === "HIGH")).toHaveLength(2);
    expect(profile()).toBe("LOW"); expect(host.querySelector('[data-scene="low"]')).not.toBeNull();
  });
  it("ends at the 2D view when the light file fails too", async () => {
    seen.failing = ["HIGH", "STANDARD", "LOW"]; await open("HIGH", 1200);
    expect(profile()).toBe("FALLBACK_2D"); expect(host.querySelector("[data-scene]")).toBeNull();
    expect(button("Pause")).toBeDefined();
  });
});
