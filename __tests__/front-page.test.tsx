// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saved = vi.hoisted(() => ({ mode: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => (saved.mode ? { value: saved.mode } : undefined) }) }));
import HomePage from "@/app/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const show = () => act(async () => root.render(<HomePage />));
beforeEach(() => { saved.mode = undefined; host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

describe("public front page", () => {
  it("opens the right sign-in for each person", async () => {
    await show();
    expect([...host.querySelectorAll(".fp-people a")].map((link) => link.getAttribute("href"))).toEqual(["/login?role=student", "/login?role=teacher", "/login?role=guardian", "/login?role=admin"]);
    expect(host.querySelector("a[href='/moe/login']")?.textContent).toBe("Ministry Officials");
    expect(host.querySelectorAll("h1")).toHaveLength(1);
  });

  it("names the portal choice and keeps the shared footer on the page's own grid", async () => {
    await show();
    expect(host.querySelector("section h2")?.textContent).toBe("Choose your portal");
    const inner = host.querySelector("footer > div")!;
    expect(inner.classList.contains("fp-wrap")).toBe(true);
    expect(inner.classList.contains("max-w-7xl")).toBe(false);
  });

  it("draws every county border above the light, so borders stay clear while the map lights up", async () => {
    await show();
    const map = host.querySelector(".vm-map")!, parts = [...map.children].map((part) => part.getAttribute("class"));
    expect(map.querySelectorAll(".vm-borders use")).toHaveLength(15);
    expect(parts.indexOf("vm-borders")).toBeGreaterThan(parts.indexOf("vm-energy"));
  });

  it("shows the map of Liberia with its message, and says that it is a goal", async () => {
    await show();
    const map = host.querySelector(".fp-hero .vm")!;
    expect(host.querySelector("h1")?.textContent).toBe("Liberia learns by doing.");
    expect(map.querySelectorAll("path[data-county]")).toHaveLength(15);
    expect([...map.querySelectorAll(".vm-journey li")].map((stage) => stage.textContent)).toEqual(["Primary", "Junior High", "Senior High", "WAEC", "Graduation"]);
    expect(map.querySelector(".vm-line")?.textContent).toBe("Every county. Every classroom. One standard.");
    expect(map.textContent).toContain("Our vision for Liberia.");
    // The credit is behind the information button (map-credit.test.tsx); no sentence stands under the map.
    expect(map.querySelector("details.vm-credit")?.hasAttribute("open")).toBe(false);
    for (const part of ["geoBoundaries", "CC BY 3.0 IGO"]) expect(map.textContent).toContain(part);
    expect(host.querySelector("input")).toBeNull();
  });

  it("shows the map when a slow phone reports \"not seen\" and \"seen\" together", async () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {};
    const stop = vi.fn();
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof report) { report = callback; } observe() {} disconnect = stop; });
    try {
      await act(async () => root.render(<HomePage />));
      const map = document.querySelector(".vm")!;
      await act(async () => report([{ isIntersecting: false }]));
      expect(map.hasAttribute("data-waiting")).toBe(true);
      expect(stop).not.toHaveBeenCalled();
      await act(async () => report([{ isIntersecting: false }, { isIntersecting: true }]));
      expect(map.hasAttribute("data-waiting")).toBe(false);
      expect(stop).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("loads the film only when it is asked for", async () => {
    await show();
    expect(host.querySelector("iframe")).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>(".fp-film button")!.click());
    expect(host.querySelector("iframe")?.getAttribute("src")).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\//);
  });

  it("starts in the saved mode and makes no count, coverage or readiness claim", async () => {
    saved.mode = "dark";
    await show();
    expect(host.querySelector(".fp")?.getAttribute("data-mode")).toBe("dark");
    expect(host.querySelector("main")?.textContent).not.toMatch(/approved lessons|full coverage|national|deployment|%/i);
  });
});
