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

  it("works out the fence when the garden changes", async () => {
    await show();
    expect(host.querySelector(".fp-controls p")?.textContent).toBe("Boima needs 26 m of fence.");
    const length = host.querySelector<HTMLInputElement>(".fp-controls input")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(length, "6"); length.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(host.querySelector(".fp-controls p")?.textContent).toBe("Boima needs 22 m of fence.");
    expect(host.querySelector(".fp-try svg")?.getAttribute("aria-label")).toContain("6 metres long and 5 metres wide");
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
