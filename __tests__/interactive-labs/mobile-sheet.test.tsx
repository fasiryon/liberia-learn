// @vitest-environment jsdom
// RX-005e / A17: the phone-portrait bottom sheet (peek, half, full) and its peek content.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { hydropowerDefinition } from "@/lib/interactive-labs/v2/definitions/hydropower";
import { initializeLab } from "@/lib/interactive-labs/v2/kernel";
import { RegistryLabPlayer } from "@/components/interactive-labs/v2/review/RegistryLabPlayer";
import { dragSnap, nextSnap, SHEET_HEIGHT } from "@/components/interactive-labs/v2/MobileSheet";

let matches = false;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((query: string) => ({ matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
});

describe("mobile bottom sheet", () => {
  it("cycles peek → half → full → peek and snaps one step per drag", () => {
    expect([nextSnap("peek"), nextSnap("half"), nextSnap("full")]).toEqual(["half", "full", "peek"]);
    expect([dragSnap("peek", -40), dragSnap("half", -40), dragSnap("full", -40)]).toEqual(["half", "full", "full"]);
    expect([dragSnap("full", 40), dragSnap("half", 40), dragSnap("peek", 40)]).toEqual(["half", "peek", "peek"]);
    expect(dragSnap("half", 10)).toBe("half");
  });

  let host: HTMLDivElement, root: Root;
  afterEach(() => { if (!host) return; act(() => root.unmount()); host.remove(); host = undefined as unknown as HTMLDivElement; });
  const mount = () => {
    host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
    act(() => root.render(<RegistryLabPlayer labId={hydropowerDefinition.id} override="FALLBACK_2D" reviewPreview={{ initialState: initializeLab(hydropowerDefinition) }} />));
  };

  it("on a phone in portrait, the peek states the task, the HUD quantities and the latest causal line; the body is hidden", () => {
    matches = false; mount();
    const sheet = host.querySelector<HTMLElement>("[data-lab-sheet]")!;
    expect(sheet.dataset.labSheet).toBe("peek");
    const peek = sheet.querySelector("[data-lab-sheet-peek]")!.textContent!;
    expect(peek).toContain(hydropowerDefinition.fidelity!.guidedPath[0].prompt);
    expect(peek).toContain("Available capacity");
    expect(peek).toContain("Delivered to city");
    expect(sheet.querySelector<HTMLElement>("#lab-sheet-body")!.hidden).toBe(true);
    const handle = sheet.querySelector<HTMLButtonElement>("button[aria-controls=lab-sheet-body]")!;
    expect(handle.getAttribute("aria-label")).toMatch(/^Lab controls and next step/);
    act(() => handle.click());
    expect([sheet.dataset.labSheet, sheet.style.getPropertyValue("--lab-sheet"), sheet.querySelector<HTMLElement>("#lab-sheet-body")!.hidden]).toEqual(["half", SHEET_HEIGHT.half, false]);
    act(() => handle.click());
    expect([sheet.dataset.labSheet, sheet.style.getPropertyValue("--lab-sheet")]).toEqual(["full", SHEET_HEIGHT.full]);
  });

  it("an open sheet never covers the picture: the picture is held in the room above it, and the readings stay in the handle", () => {
    matches = false; mount();
    const handle = host.querySelector<HTMLButtonElement>("button[aria-controls=lab-sheet-body]")!, scene = () => host.querySelector<HTMLElement>("[data-lab-held]");
    const hud = host.querySelector("[data-lab-hud-quantity]")!, readings = () => host.querySelector("[data-lab-sheet] [data-lab-readings]")!.textContent;
    expect(scene()).toBeNull();
    const before = readings();
    for (const snap of ["half", "full"] as const) {
      act(() => handle.click());
      // Picture and sheet share one number, so together they always fill the screen and never overlap.
      expect(scene()!.style.getPropertyValue("--lab-sheet")).toBe(SHEET_HEIGHT[snap]);
      expect(scene()!.querySelector("[data-lab-renderer]")).not.toBeNull();
      // The strip under the picture would take the picture's room; the same numbers stand in the handle.
      expect(hud.closest("[hidden]")).not.toBeNull();
      expect(readings()).toBe(before);
    }
    act(() => handle.click());
    expect(scene()).toBeNull();
    expect(hud.closest("[hidden]")).toBeNull();
  });

  it("no sheet is so tall that less than 30% of the screen is left for the picture", () => {
    for (const height of [SHEET_HEIGHT.half!, SHEET_HEIGHT.full!]) expect(Math.max(...[...height.matchAll(/([\d.]+)dvh/g)].map((match) => Number(match[1])))).toBeLessThanOrEqual(70);
  });

  it("on desktop or a phone in landscape, the controls stay a side column (no sheet)", () => {
    matches = true; mount();
    expect(host.querySelector("[data-lab-sheet]")).toBeNull();
    expect(host.querySelector("aside#lab-controls")).not.toBeNull();
    expect(host.querySelector("[data-lab-held]")).toBeNull();
  });
});
