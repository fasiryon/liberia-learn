// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InteractiveLabPlayer } from "@/components/interactive-labs/v2/InteractiveLabPlayer";
import { acceptLabAction, initializeLab } from "@/lib/interactive-labs/v2/kernel";
import { getInteractiveLabDefinition } from "@/lib/interactive-labs/v2/registry";
import { SHOWCASE_LAB_IDS } from "@/lib/student/showcaseLabs";

vi.mock("@/lib/db", () => ({ prisma: {} }));

let root: Root | undefined;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false })) as typeof window.matchMedia;
});
afterEach(() => { if (root) act(() => root!.unmount()); root = undefined; vi.unstubAllGlobals(); });

describe("existing observation-only showcase player", () => {
  it.each(SHOWCASE_LAB_IDS)("opens and accepts local interactions for %s without persistence", async (labId) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const host = document.createElement("div");
    root = createRoot(host);
    await act(async () => { root!.render(<InteractiveLabPlayer labId={labId} internalPreview override="FALLBACK_2D" />); });
    expect(host.textContent).not.toContain("This lab is not available.");
    const start = [...host.querySelectorAll("button")].find((button) => button.textContent === "Start exploring");
    expect(start).toBeDefined();
    await act(async () => { start!.click(); });
    expect(host.querySelector('[data-lab-active-profile="FALLBACK_2D"]')).not.toBeNull();
    const assessment = [...host.querySelectorAll("button")].find((button) => button.textContent === "Assessment");
    expect(assessment).toBeDefined();
    await act(async () => { assessment!.click(); });
    const check = [...host.querySelectorAll("button")].find((button) => button.textContent === "Check my work");
    expect(check).toBeDefined();
    await act(async () => { check!.click(); });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each(SHOWCASE_LAB_IDS)("%s is a finished lab: a real scene, things to change, and tasks that can be done", (labId) => {
    const definition = getInteractiveLabDefinition(labId)!;
    expect(definition.fidelity).toBeDefined();
    expect(definition.checks.length).toBeGreaterThan(1);
    expect(definition.checks.some((check) => check.fidelity)).toBe(true);
    const start = initializeLab(definition), changed = acceptLabAction(definition, start, { type: "mode", mode: "EXPLORE" });
    expect("state" in changed && changed.state).not.toEqual(start);
  });
  it("shows the grade of the course that the lab belongs to, and quality names a pupil can read", async () => {
    const host = document.createElement("div"); root = createRoot(host);
    await act(async () => { root!.render(<InteractiveLabPlayer labId="mount-coffee-hydropower" internalPreview override="FALLBACK_2D" />); });
    await act(async () => { [...host.querySelectorAll("button")].find((button) => button.textContent === "Start exploring")!.click(); });
    expect(host.textContent).toContain("Grade 9"); expect(host.textContent).not.toContain("Grade 8");
    expect([...host.querySelectorAll("#profile option")].map((option) => [option.getAttribute("value"), option.textContent])).toEqual([["HIGH", "Best picture"], ["STANDARD", "Good picture"], ["LOW", "Simple picture"], ["FALLBACK_2D", "Flat picture"]]);
  });
});
