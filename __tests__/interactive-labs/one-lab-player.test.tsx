// @vitest-environment jsdom
// The pupil's player downloads one lab. The right lab opens, and an unknown lab or a failed download never leaves a blank page.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { interactiveLabDefinitions } from "@/lib/interactive-labs/v2/registry";
import { OWN_PARTS } from "@/components/interactive-labs/v2/ownParts";

const h = vi.hoisted(() => ({ failing: "", tries: 0 }));
vi.mock("@/lib/interactive-labs/v2/labLoaders", async (original) => {
  const { LAB_LOADERS } = await original<typeof import("@/lib/interactive-labs/v2/labLoaders")>();
  return { LAB_LOADERS: Object.fromEntries(Object.entries(LAB_LOADERS).map(([id, load]) => [id, async () => {
    if (h.failing === id) { h.tries += 1; throw new Error("no connection"); }
    return load();
  }])) };
});
let host: HTMLDivElement, root: Root;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
});
beforeEach(() => { h.failing = ""; h.tries = 0; vi.resetModules(); vi.spyOn(console, "error").mockImplementation(() => undefined); host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear(); vi.restoreAllMocks(); });

/** Labs with a panel of their own open on it, without a start screen. */
async function open(labId: string, internalPreview = true) {
  const { InteractiveLabPlayer } = await import("@/components/interactive-labs/v2/InteractiveLabPlayer");
  await act(async () => { root.render(<InteractiveLabPlayer labId={labId} internalPreview={internalPreview} override="FALLBACK_2D" />); });
  await vi.waitFor(async () => { await act(async () => { await new Promise((done) => setTimeout(done, 10)); }); expect(host.textContent).not.toContain("Opening the lab"); }, { timeout: 8000 });
}
const press = (text: string) => act(() => [...host.querySelectorAll("button")].find((button) => button.textContent === text)!.click());

describe("the player for one lab", () => {
  it("has a file for every lab the server knows, and each file holds that same lab", async () => {
    const { LAB_LOADERS } = await vi.importActual<typeof import("@/lib/interactive-labs/v2/labLoaders")>("@/lib/interactive-labs/v2/labLoaders");
    const { interactiveLabDefinitions: known } = await import("@/lib/interactive-labs/v2/registry");
    expect(Object.keys(LAB_LOADERS).sort()).toEqual(Object.keys(known).sort());
    for (const [id, load] of Object.entries(LAB_LOADERS)) {
      const lab = await load(), server = known[id as keyof typeof known];
      expect([lab.id, lab.version, lab.title], id).toEqual([id, server.version, server.title]);
    }
  }, 30_000);
  it.each(Object.values(interactiveLabDefinitions).map((lab) => [lab.id, lab.title]))("opens %s", async (id, title) => {
    await open(id!); expect(host.textContent).toContain(title); if (!OWN_PARTS[id!]) press("Start exploring");
    expect(host.querySelector("[data-lab-active-profile]")).not.toBeNull();
  }, 30_000);
  it("brings the work tools with a lab that has them", async () => {
    await open("g7-fraction-manipulatives"); press("Start exploring");
    expect(host.querySelectorAll("select, input, button").length).toBeGreaterThan(8);
    expect(host.textContent).toMatch(/denominator|strip|parts/i);
  }, 30_000);
  it.each(["no-such-lab", "constructor", "__proto__"])("says that %s is not available", async (id) => {
    await open(id); expect(host.textContent).toBe("This lab is not available.");
  });
  it("keeps a lab without approval closed when it is not a preview", async () => {
    await open("mount-coffee-hydropower", false); expect(host.textContent).toBe("This lab is not available.");
  }, 30_000);
  it("asks twice for a lab that does not load, then says so and offers another try; another lab still opens", async () => {
    h.failing = "g9-human-heart"; await open("g9-human-heart");
    expect(h.tries).toBe(2); expect(host.querySelector("[role=alert]")?.textContent).toContain("This lab is not available. Check your connection"); expect(host.querySelector("button")?.textContent).toBe("Try again");
    await open("g4-human-heart"); expect(host.textContent).toContain("Your heart is a pump");
  }, 30_000);
});
