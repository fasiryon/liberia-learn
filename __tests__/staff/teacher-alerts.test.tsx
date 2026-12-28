// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AlertsPage from "@/app/teacher/alerts/page";

const alert = { id: "a", alertType: "INACTIVE_STUDENT", severity: "high", reason: "Musu has not opened a lesson for 9 days.", studentId: "s", weakConcept: null, weakLesson: null, recommendedAction: null, action: null, studentHref: "/teacher/student/s", createdAt: "2027-01-11T09:00:00Z" };
let host: HTMLDivElement, root: Root;
const show = async (answer: (init?: RequestInit) => Response) => { vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => answer(init))); await act(async () => root.render(<AlertsPage />)); };
const press = (name: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === name)!.click(); });
beforeEach(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("the teacher's alerts", () => {
  it("says that the alerts did not load, never that there are none", async () => {
    await show(() => Response.json({ error: "x" }, { status: 500 }));
    expect(host.querySelector("[role=alert]")!.textContent).toContain("could not load"); expect(host.textContent).not.toContain("No alerts");
  });
  it("brings an alert back when the change was not saved", async () => {
    await show((init) => init?.method === "PATCH" ? Response.json({}, { status: 500 }) : Response.json({ alerts: [alert] }));
    await press("I have looked at it");
    expect(host.textContent).toContain(alert.reason); expect(host.querySelector("[role=alert]")!.textContent).toContain("not saved");
  });
  it("takes it away when the change was saved", async () => {
    await show((init) => init?.method === "PATCH" ? Response.json({ ok: true }) : Response.json({ alerts: [alert] }));
    // The filter above the list has the same words, so press the one on the alert itself.
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>("[data-testid=alert-card] button")].find((b) => b.textContent === "Put away")!.click(); });
    expect(host.textContent).not.toContain(alert.reason); expect(host.querySelector("[role=alert]")).toBeNull();
  });
});
