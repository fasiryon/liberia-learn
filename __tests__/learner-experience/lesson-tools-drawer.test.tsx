// @vitest-environment jsdom
// On a phone the tutor button sits in the "Lesson tools" sheet: the sheet must make way for the tutor it opens.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
import { AskTutorButton, OPEN_TUTOR_EVENT } from "@/components/experience/AskTutorButton";
import { ContentsDrawer } from "@/components/experience/ContentsDrawer";

let root: Root; let host: HTMLDivElement; let answers = true;
const tutor = (event: Event) => { if (answers) (event as CustomEvent).detail.handled = true; };
beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; answers = true;
  window.addEventListener(OPEN_TUTOR_EVENT, tutor);
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root.render(<ContentsDrawer label="Lesson tools" closeOnSelect={false}><AskTutorButton identity={{ lessonId: "l1" } as never} /><button type="button">Calculator</button></ContentsDrawer>));
  await act(async () => host.querySelector<HTMLButtonElement>(".ll4-drawer-trigger")!.click());
});
afterEach(() => { act(() => root.unmount()); host.remove(); window.removeEventListener(OPEN_TUTOR_EVENT, tutor); });
const sheet = () => host.querySelector("[role=dialog]");
const press = (name: string) => act(async () => [...sheet()!.querySelectorAll("button")].find((button) => button.textContent!.includes(name))!.click());

it("closes when the tutor opens", async () => { await press("Ask the AI tutor"); expect(sheet()).toBeNull(); expect(document.body.style.overflow).toBe(""); });
it("closes even when the tutor started listening after the sheet opened", async () => {
  window.removeEventListener(OPEN_TUTOR_EVENT, tutor); window.addEventListener(OPEN_TUTOR_EVENT, tutor);
  await press("Ask the AI tutor"); expect(sheet()).toBeNull();
});
it("stays open for a tool, and when no tutor answered", async () => {
  await press("Calculator"); expect(sheet()).not.toBeNull();
  answers = false; await press("Ask the AI tutor"); expect(sheet()).not.toBeNull();
});
