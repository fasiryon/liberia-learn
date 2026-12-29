// @vitest-environment jsdom
/** Restoring an earlier version shows it in the editor, a lesson that did not load cannot be saved over, and sharing says what was saved. */
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ lessonId: "l-1" }) }));
// Like the real editor: it reads its text once, when it starts.
vi.mock("@/components/editor/LessonEditor", () => ({
  LessonEditor: ({ initialContent, onChange }: { initialContent?: string; onChange: (html: string) => void }) => {
    const [text, setText] = useState(initialContent ?? "");
    return <textarea value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value); }} />;
  },
}));

import LessonEditPage from "@/app/teacher/lessons/[lessonId]/edit/page";
import LessonSharePage from "@/app/teacher/lessons/[lessonId]/share/page";

let root: Root, box: HTMLElement, detail = 200, share = 200;
const calls: { url: string; method: string; body: any }[] = [];
const press = (name: string) => act(async () => { [...box.querySelectorAll("button")].find((b) => b.textContent === name)!.click(); });
const show = (page: React.ReactElement) => act(async () => { root.render(page); });

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  detail = 200; share = 200; calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.endsWith("/detail")) return detail === 200 ? answer({ id: "l-1", contentId: "c-1", title: "Fractions", bodyHtml: "<p>New</p>", editReviewStatus: null, learningObjectives: ["Halves"] }) : answer({ error: "Not found" }, detail);
    if (url.endsWith("/versions")) return answer({ versions: [{ id: "v", bodyHtml: "<p>Old</p>", metadata: null, createdAt: "2027-01-11T09:00:00Z", author: null }] });
    if (url.endsWith("/dashboard")) return answer({ schoolId: "s-1" });
    return share === 200 ? answer({}) : answer({ error: "Forbidden or lesson not found" }, share);
  }));
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

it("shows the restored version in the editor and saves that text", async () => {
  await show(<LessonEditPage />);
  expect(box.querySelector("textarea")!.value).toBe("<p>New</p>");
  await press("Earlier versions");
  await press("Restore");
  expect(box.querySelector("textarea")!.value).toBe("<p>Old</p>");
  await press("Save Draft");
  expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { title: "Fractions", bodyHtml: "<p>Old</p>" } });
});

it("offers no empty form when the lesson did not load", async () => {
  detail = 404;
  await show(<LessonEditPage />);
  expect(box.querySelector("[role=alert]")!.textContent).toContain("Not found");
  expect(box.querySelector("textarea")).toBeNull();
  expect(box.textContent).not.toContain("Save Draft");
});

it("can stop sharing without sharing again first, and claims nothing before an answer", async () => {
  await show(<LessonSharePage />);
  expect(box.querySelector("[role=status]")).toBeNull();
  await press("Stop sharing");
  expect(calls.at(-1)).toMatchObject({ method: "DELETE", body: { schoolId: "s-1" } });
  expect(box.querySelector("[role=status]")!.textContent).toBe("This lesson is no longer shared.");
  share = 403;
  await press("Share with my school");
  expect(box.querySelector("[role=status]")).toBeNull();
  expect(box.querySelector("[role=alert]")!.textContent).toContain("Forbidden");
});
