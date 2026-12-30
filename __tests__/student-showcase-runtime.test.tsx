// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RegistryLabPlayer } from "@/components/interactive-labs/v2/review/RegistryLabPlayer";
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
    await act(async () => { root!.render(<RegistryLabPlayer labId={labId} internalPreview override="FALLBACK_2D" />); });
    expect(host.textContent).not.toContain("This lab is not available.");
    if (labId === "mount-coffee-hydropower") {
      // The Control Room has no start screen, modes or marks: one turn of the year is its work.
      for (const name of ["Yes, enough", "Run May and June"]) await act(async () => { [...host.querySelectorAll("button")].find((button) => button.textContent === name)!.click(); });
      expect(host.querySelector('[data-control-room][data-phase="running"], [data-control-room][data-phase="done"]')).not.toBeNull();
      expect(host.querySelector('[data-lab-active-profile="FALLBACK_2D"]')).not.toBeNull(); expect(fetch).not.toHaveBeenCalled();
      return;
    }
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
    expect(definition.fidelity!.turns?.count ?? definition.checks.length).toBeGreaterThan(1);
    expect(definition.checks.some((check) => check.fidelity)).toBe(true);
    const start = initializeLab(definition), changed = acceptLabAction(definition, start, definition.fidelity!.turns ? { type: "set-variable", variableId: "homes", value: 1 } : { type: "mode", mode: "EXPLORE" });
    expect("state" in changed && changed.state).not.toEqual(start);
  });
  it("belongs to the grade of its course, and has quality names a pupil can read", async () => {
    const host = document.createElement("div"); root = createRoot(host);
    await act(async () => { root!.render(<RegistryLabPlayer labId="mount-coffee-hydropower" internalPreview override="FALLBACK_2D" />); });
    expect(getInteractiveLabDefinition("mount-coffee-hydropower")!.grade).toBe(9); expect(host.textContent).not.toContain("Grade 8");
    expect([...host.querySelectorAll("#profile option")].map((option) => [option.getAttribute("value"), option.textContent])).toEqual([["HIGH", "Best picture"], ["STANDARD", "Good picture"], ["LOW", "Simple picture"], ["FALLBACK_2D", "Flat picture"]]);
  });
});
