// @vitest-environment jsdom
/** A formal exam: when the time is over the answers go once, are never lost, and are never said to be sent when they are not. */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StudentExamSessionClient from "@/app/student/exams/[examId]/StudentExamSessionClient";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement, root: Root, sends: any[], reply: () => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const questions = ["One?", "Two?"].map((prompt, index) => ({ id: `q${index}`, prompt, options: ["a", "b"], moeCode: "x", points: 1 }));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const press = (name: string) => act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent!.trim() === name)!.click(); });
const choose = (at: number) => act(async () => { host.querySelectorAll<HTMLInputElement>("input[type=radio]")[at].click(); });
const saved = () => sessionStorage.getItem("exam_session_e1");
const open = async () => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); await act(async () => root.render(<StudentExamSessionClient examId="e1" />)); await wait(0); };

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-10-09T09:00:00Z") }); sessionStorage.clear(); sends = [];
  reply = () => json({ score: 0.5, passed: false });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/start")) return json({ attemptId: "at1", title: "Term exam", timeLimit: 1, startedAt: "2026-10-09T09:00:00Z", questions });
    sends.push(JSON.parse(String(init?.body))); return reply();
  }));
  await open();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("formal exam", () => {
  it("offers the hand-in only when every question has an answer, and asks once more", async () => {
    await choose(0); expect(host.textContent).toContain("Still to answer: 2"); expect(host.textContent).not.toContain("Hand in exam");
    await press("Next"); await choose(1); await press("Hand in exam"); expect(sends).toHaveLength(0);
    await press("Yes, hand in"); await wait(0); expect(sends).toHaveLength(1); expect(sends[0].answers).toEqual([0, 1]); expect(host.textContent).toContain("50%"); expect(saved()).toBeNull();
  });
  it("sends once when the time is over, with an empty answer as empty", async () => {
    await choose(1); await wait(61_000); expect(sends).toHaveLength(1); expect(sends[0].answers).toEqual([1, -1]); expect(host.textContent).toContain("Your exam is handed in");
  });
  it("does not send in a loop without a connection, keeps the answers, and sends when it is back", async () => {
    reply = () => Promise.reject(new TypeError("Failed to fetch"));
    await choose(1); await wait(90_000);
    expect(sends).toHaveLength(1); expect(JSON.parse(saved()!).answers).toEqual([1, -1]);
    expect(host.textContent).toContain("not sent yet"); expect(host.textContent).not.toContain("Failed to fetch");
    await press("Send my answers"); await wait(0); expect(sends).toHaveLength(2);
    reply = () => json({ score: 0.5, passed: false });
    await act(async () => { window.dispatchEvent(new Event("online")); }); await wait(0);
    expect(sends).toHaveLength(3); expect(host.textContent).toContain("Your exam is handed in"); expect(saved()).toBeNull();
  });
  it("says so when the server already has the exam", async () => {
    reply = () => json({ error: "Attempt already submitted" }, 409);
    await wait(61_000); expect(host.textContent).toContain("already handed in"); expect(host.textContent).not.toContain("not sent yet"); expect(saved()).toBeNull(); expect(sends).toHaveLength(1);
  });
  it("counts from the time the server gave and shows real choices", () => {
    expect(host.querySelector("[role=timer]")!.textContent).toContain("1:00 left"); expect(host.querySelector("legend")!.textContent).toBe("One?"); expect(host.querySelectorAll("input[type=radio]")).toHaveLength(2);
  });
});
