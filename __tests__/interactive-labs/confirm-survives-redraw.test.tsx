// @vitest-environment jsdom
// A part that asks "Confirm?" is taken away and given back by every redraw of the scene. The question must survive that.
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type SceneProps = { pendingControlId: string | null; onPick: (pick: unknown) => void; onReady?: () => void };
vi.mock("@/components/interactive-labs/v2/WebGLScene", () => ({
  WebGLScene: ({ pendingControlId, onPick, onReady }: SceneProps) => {
    const layer = useRef<HTMLDivElement>(null), pick = useRef(onPick); pick.current = onPick;
    useEffect(() => { onReady?.(); }, []);
    // The same steps as the real scenes: replace the parts, then give the focus back. Chrome reports a removed part as focus lost; jsdom does not, so blur() says it.
    useEffect(() => {
      const had = document.activeElement?.id === "part", part = document.getElementById("part") ?? document.createElement("button");
      part.id = "part"; part.textContent = pendingControlId ? "Confirm?" : "Switch";
      part.onclick = () => pick.current({ kind: "item", item: { id: "switch-lever", kind: "component", control: {} } });
      if (had) part.blur(); layer.current!.replaceChildren(part); if (had) part.focus();
    });
    return <div ref={layer} />;
  },
}));
const { LabPlayer } = await import("@/components/interactive-labs/v2/LabPlayer");
const { circuitDefinition } = await import("@/lib/interactive-labs/v2/definitions/circuit");

let host: HTMLDivElement, root: Root;
const wait = () => act(async () => { await new Promise((done) => setTimeout(done, 60)); });
const part = () => document.getElementById("part") as HTMLButtonElement;
const press = async () => { act(() => { part().focus(); part().click(); }); await wait(); };
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never;
  Object.assign(window, { WebGLRenderingContext: function WebGLRenderingContext() {}, WebGL2RenderingContext: function WebGL2RenderingContext() {} });
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
  act(() => root.render(<><LabPlayer definition={circuitDefinition} internalPreview override="LOW" /><button id="outside">Outside</button></>));
  act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "Start exploring")?.click());
  await vi.waitFor(async () => { await wait(); expect(part()).not.toBeNull(); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear(); });

it("the second press works the switch", async () => {
  await press(); expect(part().textContent).toBe("Confirm?"); expect(host.querySelector("[data-lab-pending-control]")).not.toBeNull();
  const shown = host.textContent; await press(); expect(part().textContent).toBe("Switch"); expect(host.textContent).not.toBe(shown);
  expect(host.querySelector("#lab-controls [role=switch]")!.getAttribute("aria-checked")).toBe("true");
});
it("going elsewhere still drops the question", async () => {
  await press(); expect(part().textContent).toBe("Confirm?");
  act(() => document.getElementById("outside")!.focus()); await wait(); expect(part().textContent).toBe("Switch");
});
