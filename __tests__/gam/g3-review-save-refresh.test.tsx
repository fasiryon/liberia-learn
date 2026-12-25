// @vitest-environment jsdom
/**
 * Atlas G-3 REVISE P2-1: after a successful official save, the review screen must show the authoritative teacher mark
 * and withdraw the Approve/Override actions WITHOUT a manual reload, so an authorized teacher cannot repeat an official
 * write while the screen still says "Awaiting teacher mark". router.refresh() alone does not refetch client-held state.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { TeacherReviewLoader } from "@/components/teacher/TeacherReviewLoader";

const unscored = {
  submissionId: "sub1", homeworkId: "hw1", homeworkTitle: "Fractions practice", studentId: "st1", studentName: "Ada K.",
  submittedAt: "2026-11-05T10:00:00.000Z", ai: { score: 82.6, feedback: "Good work", status: "PROVISIONAL" }, official: null,
};
const scored = { ...unscored, official: { score: 83, notes: null, status: "TEACHER_SCORED" } };
const json = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

let root: Root | null = null;
let host: HTMLElement;
let homeworkResponses: unknown[];
let postStatus: number;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.includes("/homework-review")) return json({ canGradeOfficial: true, submissions: [homeworkResponses.shift() ?? scored] });
  if (url.includes("/preview-evidence")) return json({ error: "Not found" }, 404);
  if (url === "/api/homework/grade" && init?.method === "POST") return json(postStatus === 200 ? { success: true } : postStatus === 409 ? { error: "This mark changed since you loaded it.", code: "MARK_CHANGED" } : { error: "Forbidden" }, postStatus);
  throw new Error(`unexpected fetch ${url}`);
});

const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); }); };
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const homeworkGets = () => fetchMock.mock.calls.filter(([u]) => String(u).includes("/homework-review")).length;

beforeEach(async () => {
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  homeworkResponses = [unscored, scored];
  postStatus = 200;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<TeacherReviewLoader classId="c1" />); });
  await flush();
});
afterEach(() => { if (root) act(() => root!.unmount()); root = null; host.remove(); vi.unstubAllGlobals(); });

describe("G-3 save then authoritative refresh", () => {
  it("after Approve succeeds, refetches and shows the official mark with no grading actions left", async () => {
    expect(host.textContent).toContain("Awaiting teacher mark");
    expect(button("Approve AI suggestion")).toBeDefined();
    await act(async () => { button("Approve AI suggestion")!.click(); });
    await flush();
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/homework/grade")).toHaveLength(1);
    expect(homeworkGets()).toBe(2);
    expect(host.textContent).toContain("Official: 83%");
    expect(host.textContent).not.toContain("Awaiting teacher mark");
    expect(button("Approve AI suggestion")).toBeUndefined();
    expect(button("Override")).toBeUndefined();
  });

  it("a 409 MARK_CHANGED (someone else marked first) refetches and shows that mark, with no second write offered", async () => {
    postStatus = 409;
    await act(async () => { button("Approve AI suggestion")!.click(); });
    await flush();
    expect(homeworkGets()).toBe(2);
    expect(host.textContent).toContain("Official: 83%");
    expect(button("Approve AI suggestion")).toBeUndefined();
  });

  it("a refused save shows the error, does not refetch, and leaves the mark unofficial", async () => {
    postStatus = 403;
    await act(async () => { button("Approve AI suggestion")!.click(); });
    await flush();
    expect(homeworkGets()).toBe(1);
    expect(host.textContent).toContain("Forbidden");
    expect(host.textContent).toContain("Awaiting teacher mark");
  });
});
