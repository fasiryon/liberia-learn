// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StudentAssignmentsPage from "@/app/student/assignments/page";

const work = (id: string, over: Record<string, unknown> = {}) => ({ id, title: id, description: "", className: "Class 7A", subject: "MATH", dueAt: null, createdAt: "", points: 10, isNew: false, isOverdue: false, submission: null, ...over });
const sent = (score: number | null) => ({ submission: { id: "s", score, turnedInAt: "2026-10-12T14:00:00Z" } });
let root: Root; let host: HTMLDivElement; const read = vi.fn();
const answer = (assignments: unknown[]) => read.mockResolvedValue({ ok: true, json: async () => ({ assignments, count: assignments.length, newCount: 0 }) });
beforeEach(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; read.mockReset(); vi.stubGlobal("fetch", read); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
async function open() {
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root.render(<StudentAssignmentsPage />)); return host;
}
const part = (id: string) => host.querySelector(`section[aria-labelledby=${id}]`)?.textContent ?? "";

it("puts work to do before work handed in, and shows only a real mark", async () => {
  answer([work("Late", { isOverdue: true, dueAt: "2026-10-12T14:00:00Z" }), work("Waiting", sent(null)), work("Zero", sent(0))]);
  await open();
  expect(part("assignments-todo")).toContain("Late"); expect(part("assignments-todo")).toContain("Overdue");
  expect(part("assignments-sent")).toMatch(/Waiting.*Not marked yet.*Zero.*Mark: 0/);
});
it("says there is no work only when the server said so", async () => { answer([]); expect((await open()).textContent).toContain("No assignments yet"); });
it("a failed first read says so instead of loading for ever, and Refresh recovers", async () => {
  read.mockResolvedValue({ ok: false, json: async () => ({ error: "down" }) }); await open();
  expect(host.querySelector("[role=alert]")!.textContent).toContain("could not be loaded");
  expect(host.textContent).not.toContain("Loading"); expect(host.textContent).not.toContain("No assignments yet");
  answer([work("Back")]); await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Refresh")!.click());
  expect(host.querySelector("[role=alert]")).toBeNull(); expect(part("assignments-todo")).toContain("Back");
});
