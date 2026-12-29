// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GlobalSearch } from "@/components/GlobalSearch";

const answers: Array<{ url: string; arrive: (title: string) => void }> = [];
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); answers.length = 0;
  vi.stubGlobal("fetch", vi.fn((url: string) => new Promise((done) => { answers.push({ url, arrive: (title) => done(new Response(JSON.stringify({ lessons: [{ contentId: title, title, subject: "MATH", grade: 4 }], events: [], assignments: [] }))) }); })));
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
  await act(async () => { root.render(<GlobalSearch />); });
});
afterEach(() => { host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const type = async (words: string) => {
  const input = document.querySelector("input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, words); input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it("leaves no timer behind when the page is left", async () => {
  await act(async () => { root.unmount(); });
  expect(vi.getTimerCount()).toBe(0);
});

it("shows the answer to the newest words, also when an older answer comes later", async () => {
  await act(async () => { host.querySelector("button")!.click(); }); await wait(60);
  await type("frac"); await wait(300); await type("fractions"); await wait(300);
  expect(answers.map((row) => new URL(row.url, "http://x").searchParams.get("q"))).toEqual(["frac", "fractions"]);
  await act(async () => { answers[1].arrive("Newest"); }); await wait(0);
  await act(async () => { answers[0].arrive("Older"); }); await wait(0);
  expect(document.body.textContent).toContain("Newest"); expect(document.body.textContent).not.toContain("Older");
  await act(async () => { root.unmount(); });
});
