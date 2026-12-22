// @vitest-environment jsdom
/**
 * CoS interim REVISE 5cd2d818: a gated fetch made by a page while it loads (its effects run before the prompt's) must
 * still produce the prompt; the prompt warns about unsaved input, takes focus and clears on a route change.
 */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let pathname = "/moe/policies";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const STEP_UP = "/auth/step-up?callbackUrl=%2Fmoe%2Fpolicies";
const calls: string[] = [];
beforeAll(() => {
  // The browser's fetch, before the prompt module loads (as in the real app).
  window.fetch = vi.fn(async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ code: "PRIVILEGED_STEP_UP_REQUIRED", stepUpUrl: STEP_UP }), { status: 428, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null, host: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; calls.length = 0; });

/** A page that loads gated data in its own effect, rendered BEFORE the prompt, so its effect runs first. */
function LoadsOnMount({ done }: { done: (status: number) => void }) {
  useEffect(() => { void fetch("/api/moe/override").then((r) => done(r.status)); }, [done]);
  return <p>policies</p>;
}

async function mount(element: React.ReactNode) {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(async () => { root!.render(element); });
}

describe("StepUpRequiredPrompt as mounted in the app", () => {
  it("a gated fetch made on page load (before the prompt's effect) still shows the prompt; the request is made once", async () => {
    const { StepUpRequiredPrompt } = await import("@/components/StepUpRequiredPrompt");
    let status = 0;
    await mount(<><LoadsOnMount done={(s) => { status = s; }} /><StepUpRequiredPrompt /></>);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(status).toBe(428);
    expect(calls).toEqual(["/api/moe/override"]);
    const dialog = document.querySelector("[data-step-up-required]") as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelector("a[data-step-up-link]")?.getAttribute("href")).toBe(STEP_UP);
    expect(dialog.textContent).toMatch(/not saved will be lost/);
    expect(document.activeElement).toBe(dialog);
  });

  it("an answer that arrives BEFORE the prompt mounts is kept and shown when it mounts (no dropped early offer)", async () => {
    const { StepUpRequiredPrompt } = await import("@/components/StepUpRequiredPrompt");
    pathname = "/moe/policies";
    const r = await fetch("/api/moe/override"); // completes while no prompt is mounted: the event has no listener
    expect(r.status).toBe(428);
    expect(document.querySelector("[data-step-up-required]")).toBeNull();
    await mount(<StepUpRequiredPrompt />);
    const dialog = document.querySelector("[data-step-up-required]");
    expect(dialog, "the early offer is shown on mount").not.toBeNull();
    expect(dialog!.querySelector("a[data-step-up-link]")?.getAttribute("href")).toBe(STEP_UP);
  });

  it("a route change clears the prompt", async () => {
    const { StepUpRequiredPrompt } = await import("@/components/StepUpRequiredPrompt");
    pathname = "/moe/policies";
    await mount(<StepUpRequiredPrompt />);
    await act(async () => { await fetch("/api/moe/override"); });
    expect(document.querySelector("[data-step-up-required]")).not.toBeNull();
    pathname = "/moe/dashboard";
    await act(async () => { root!.render(<StepUpRequiredPrompt />); });
    expect(document.querySelector("[data-step-up-required]")).toBeNull();
  });
});
