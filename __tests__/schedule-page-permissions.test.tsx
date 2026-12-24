// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SchedulePage from "@/app/teacher/schedule/page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const REFUSED = "Your school's administrator can assign you.";
const lesson = (id: string, title: string, canChange: boolean) => ({ id, title, canChange, classId: "c-1", className: "Grade 4 A", contentId: id, subject: "MATH", scheduledDate: "2027-01-11T00:00:00.000Z", completedCount: 0, totalStudents: 0, isDelivered: false, lessonPlan: null });
let root: Root, box: HTMLElement, removeStatus: number;

beforeEach(async () => {
  removeStatus = 200;
  box = document.body.appendChild(document.createElement("div")); root = createRoot(box);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "DELETE") return { ok: removeStatus === 200, status: removeStatus, json: async () => ({ error: REFUSED }) };
    if (String(url).startsWith("/api/teacher/meetings")) return { ok: true, json: async () => ({ meetings: [] }) };
    return { ok: true, json: async () => ({
      items: [lesson("mine", "My lesson", true), lesson("theirs", "Their lesson", false)], timetable: [], savedLessonPlans: [], weekStart: "2027-01-11T00:00:00.000Z",
      classes: [{ id: "c-1", name: "Grade 4 A", subject: "MATH", addSubjects: null }, { id: "c-2", name: "Grade 5 B", subject: "MATH", addSubjects: ["SCIENCE"] }, { id: "c-3", name: "Grade 6 C", subject: "MATH", addSubjects: [] }],
    }) };
  }));
  await act(async () => { root.render(<SchedulePage />); });
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

const card = (title: string) => [...box.querySelectorAll("p")].find((p) => p.textContent === title)!.parentElement!;
const press = async (scope: HTMLElement, name: string) => act(async () => { [...scope.querySelectorAll("button")].find((b) => b.textContent!.trim() === name)!.click(); });
const options = (index: number) => [...box.querySelectorAll("form select")[index].querySelectorAll("option")].map((o) => o.value).filter(Boolean);

it("a lesson the teacher may not change stays visible, with a plain reason and no buttons that would be refused", () => {
  expect(card("My lesson").textContent).toMatch(/Mark Delivered.*Remove/);
  expect(card("Their lesson").textContent).not.toMatch(/Mark Delivered|Remove/);
  expect(card("Their lesson").textContent).toContain("Your school's administrator can assign you");
});

it("a refused removal keeps the lesson on the page and says why", async () => {
  removeStatus = 403;
  await press(card("My lesson"), "Remove");
  expect(box.textContent).toContain("My lesson");
  expect(box.textContent).toContain(REFUSED);
});

it("an accepted removal takes the lesson off the page", async () => {
  await press(card("My lesson"), "Remove");
  expect(box.textContent).not.toContain("My lesson");
});

it("the form offers only classes and subjects the teacher may add to, before a lesson is written", async () => {
  await press(box, "Schedule Lesson");
  expect(options(0)).toEqual(["c-1", "c-2"]);
  const select = box.querySelector("form select") as HTMLSelectElement;
  await act(async () => { select.value = "c-2"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(options(1)).toEqual(["SCIENCE"]);
  expect((box.querySelectorAll("form select")[1] as HTMLSelectElement).value).toBe("SCIENCE");
});
