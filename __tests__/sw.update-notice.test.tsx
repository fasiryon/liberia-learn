// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServiceWorkerRegistration } from "@/components/ServiceWorkerRegistration";

const announced = vi.fn();
let host: HTMLDivElement, root: Root;

/** The browser's own order: a new worker is "installed" and waiting before it becomes active, on a first visit too. */
async function visit(olderCopy: boolean, waitingAtStart = false) {
  const worker = Object.assign(new EventTarget(), { state: "installing" });
  const registration = Object.assign(new EventTarget(), {
    active: olderCopy ? { state: "activated" } : null, waiting: waitingAtStart ? worker : null, installing: worker, update: vi.fn(async () => undefined),
  });
  vi.stubGlobal("navigator", Object.assign(Object.create(window.navigator), { serviceWorker: { register: vi.fn(async () => registration) } }));
  await act(async () => root.render(<ServiceWorkerRegistration />));
  if (!waitingAtStart) {
    registration.dispatchEvent(new Event("updatefound"));
    worker.state = "installed"; registration.waiting = worker;
    worker.dispatchEvent(new Event("statechange"));
  }
}

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
  announced.mockReset(); window.addEventListener("liberialearn-pwa-update-available", announced);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); window.removeEventListener("liberialearn-pwa-update-available", announced); vi.unstubAllGlobals(); });

describe("the notice that an update is ready", () => {
  it("stays away on a first visit, when nothing older is on the device", async () => {
    await visit(false);
    expect(announced).not.toHaveBeenCalled();
  });
  it("stays away when a first visit is already waiting as the page starts", async () => {
    await visit(false, true);
    expect(announced).not.toHaveBeenCalled();
  });
  it("comes when a newer copy waits behind an older one", async () => {
    await visit(true);
    expect(announced).toHaveBeenCalledTimes(1);
  });
  it("comes when a newer copy was already waiting as the page starts", async () => {
    await visit(true, true);
    expect(announced).toHaveBeenCalledTimes(1);
  });
});
