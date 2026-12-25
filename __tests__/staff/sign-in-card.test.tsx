// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SignInCards } from "@/components/staff/SignInCards";
import { SignInDetails } from "@/components/staff/SignInDetails";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const PIN = "482913";
const card = (userId = "u1") => ({ userId, schoolName: "Sample School", name: "Sample Pupil", loginId: "LBR-1", roleLabel: "Student" });

/** Pages of one site that share a name hear each other, and never themselves. */
class Line {
  static open = new Set<Line>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) { Line.open.add(this); }
  postMessage(data: unknown) { for (const other of [...Line.open]) if (other !== this && other.name === this.name) setTimeout(() => { if (Line.open.has(other)) other.onmessage?.({ data }); }, 0); }
  close() { Line.open.delete(this); }
}

let roots: Root[], opened: string[];
const show = (view: React.ReactElement) => { const box = document.body.appendChild(document.createElement("div")); const root = createRoot(box); roots.push(root); act(() => root.render(view)); return box; };
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pressPrint = () => {
  const box = show(<SignInDetails person={{ userId: "u1", name: "Sample Pupil", loginId: "LBR-1", tempPin: PIN, phone: null }} onClose={() => {}} />);
  act(() => [...box.querySelectorAll("button")].find((b) => b.textContent === "Print the card")!.click());
  return opened[0];
};
const visit = (address: string, userId = "u1") => { window.history.replaceState(null, "", address); return show(<SignInCards card={card(userId)} />); };

beforeEach(() => { vi.useFakeTimers(); Line.open.clear(); roots = []; opened = []; vi.stubGlobal("BroadcastChannel", Line); window.print = vi.fn(); vi.spyOn(window, "open").mockImplementation((url) => { opened.push(String(url)); return null; }); });
afterEach(() => { roots.forEach((root) => act(() => root.unmount())); document.body.innerHTML = ""; vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the sign-in card", () => {
  it("opens an address without the PIN, and shows and prints it only after it is handed over", async () => {
    const address = pressPrint();
    expect(address).toMatch(/^\/admin\/credential-card\?userId=u1#[0-9a-f-]{36}$/); expect(address).not.toContain(PIN);
    const page = visit(address);
    expect(page.textContent).not.toContain(PIN); expect(window.print).not.toHaveBeenCalled();
    await pass(50);
    expect(page.textContent!.match(new RegExp(PIN, "g"))).toHaveLength(2);
    expect(page.textContent).toContain("LBR-1"); expect(page.textContent).toContain("liberialearn.edu.lr");
    expect(window.print).toHaveBeenCalledTimes(1); expect(window.location.href).not.toContain(PIN); expect(Line.open.size).toBe(0);
  });
  it("gives the PIN once: a second visit to the same address says it is gone", async () => {
    const address = pressPrint(); visit(address); await pass(50);
    const again = visit(address); await pass(5_000);
    expect(again.querySelector('[role="alert"]')!.textContent).toContain("no longer here"); expect(again.textContent).not.toContain(PIN); expect(window.print).toHaveBeenCalledTimes(1);
  });
  it("gives nothing to a card for another person", async () => {
    const page = visit(pressPrint(), "u2"); await pass(5_000);
    expect(page.textContent).not.toContain(PIN); expect(page.querySelector('[role="alert"]')).not.toBeNull();
  });
  it("stops offering the PIN after two minutes", async () => {
    const address = pressPrint(); await pass(120_001); const page = visit(address); await pass(5_000);
    expect(page.textContent).not.toContain(PIN); expect(Line.open.size).toBe(0);
  });
  it("says so at once when the address has no name in it", () => {
    expect(visit("/admin/credential-card?userId=u1").querySelector('[role="alert"]')!.textContent).toContain("no longer here"); expect(window.print).not.toHaveBeenCalled();
  });
});
