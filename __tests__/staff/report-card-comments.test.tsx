// @vitest-environment jsdom
// Teacher report cards: the chosen class and term stay on the page, and a comment that is not saved says so.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import ReportCards from "@/app/teacher/report-cards/page";

let root: Root, host: HTMLDivElement, lists: { url: string; answer: (body: object) => void }[], saves: number;
const lookups = { classes: [{ id: "c", name: "Grade 7", subject: "MATH" }], academicYears: [{ id: "y", yearLabel: "2026/2027", terms: [{ id: "t1", name: "Term 1" }, { id: "t2", name: "Term 2" }] }] };
const card = (name: string, status = "DRAFT") => ({ id: name, name, reportCard: { id: `card-${name}`, status, generatedAt: "2027-01-12T09:00:00Z", teacherComment: "Old words" } });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
const answer = async (index: number, students?: object[]) => { await act(async () => lists[index].answer({ ...lookups, ...(students ? { students } : {}) })); await settle(); };
const choose = (index: number, value: string) => act(async () => { const box = host.querySelectorAll("select")[index]; box.value = value; box.dispatchEvent(new Event("change", { bubbles: true })); });
const save = async () => { await act(async () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); await settle(); };

beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(async () => {
  lists = []; saves = 200;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => init?.method === "PATCH"
    ? Promise.resolve(Response.json(saves === 200 ? {} : { error: "Report card not found" }, { status: saves }))
    : new Promise((done) => lists.push({ url, answer: (body) => done(Response.json(body)) })));
  host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
  await act(async () => root.render(<ReportCards />)); await answer(0);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

describe("teacher report cards", () => {
  it("asks once for the chosen class and term, and keeps those pupils on the page", async () => {
    await choose(0, "c"); await choose(1, "t1");
    expect(lists.map((list) => list.url)).toEqual(["/api/admin/report-cards", "/api/admin/report-cards?classId=c&termId=t1"]);
    await answer(1, [card("Musu")]);
    expect(host.textContent).toContain("Musu");
  });
  it("never shows a late answer for another term", async () => {
    await choose(0, "c"); await choose(1, "t1"); await choose(1, "t2");
    await answer(2, [card("Second")]); await answer(1, [card("First")]);
    expect(host.textContent).toContain("Second"); expect(host.textContent).not.toContain("First");
  });
  it("says when a comment is saved, and when it is not", async () => {
    await choose(0, "c"); await choose(1, "t1"); await answer(1, [card("Musu")]);
    saves = 404; await save();
    expect(host.querySelector("[role=alert]")!.textContent).toContain("Report card not found"); expect(lists).toHaveLength(2);
    saves = 200; await save(); await answer(2, [card("Musu")]);
    expect(host.querySelector("[role=alert]")).toBeNull(); expect(host.textContent).toContain("Comment saved.");
  });
  it("offers no comment box on a published card", async () => {
    await choose(0, "c"); await choose(1, "t1"); await answer(1, [card("Musu", "PUBLISHED")]);
    expect(host.querySelector("textarea")).toBeNull(); expect(host.textContent).toContain("Old words");
  });
});
