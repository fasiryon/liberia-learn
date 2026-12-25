// @vitest-environment jsdom
// The teacher's Schedule: one day at a time, and only the changes the server would accept.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SchedulePage from "@/app/teacher/schedule/page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const REFUSED = "Your school's administrator can assign you.";
const lesson = (id: string, title: string, extra: object = {}) => ({ id, title, canChange: true, classId: "c-1", className: "Grade 4 A", contentId: id, subject: "MATH", scheduledDate: "2027-01-11T00:00:00.000Z", startTime: null, endTime: null, periodNumber: null, completedCount: 0, totalStudents: 30, isDelivered: false, lessonPlan: null, ...extra });
const slot = (id: string, periodLabel: string, startTime: string, endTime: string, extra: object = {}) => ({ id, classId: "c-1", mine: true, subject: "MATH", dayOfWeek: "MONDAY", periodLabel, startTime, endTime, room: null, class: { name: "Grade 4 A" }, lessonPlan: null, ...extra });
const CLASSES = [{ id: "c-1", name: "Grade 4 A", subject: "MATH", addSubjects: null }, { id: "c-2", name: "Grade 5 B", subject: "MATH", addSubjects: ["SCIENCE"] }, { id: "c-3", name: "Grade 6 C", subject: "MATH", addSubjects: [] }];
let root: Root, box: HTMLElement, week: any, status: number, down: boolean, sent: Array<[string, string, any]>;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-01-11T08:20:00Z"), toFake: ["Date"] });
  status = 200; down = false; sent = [];
  week = { items: [lesson("mine", "My lesson"), lesson("theirs", "Their lesson", { canChange: false })], timetable: [], timetableLessons: [], savedLessonPlans: [], classes: CLASSES };
  vi.stubGlobal("confirm", vi.fn(() => true));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const answer = (body: unknown, code = 200) => ({ ok: code === 200, status: code, json: async () => body });
    if (init?.method) { sent.push([init.method, String(url), init.body ? JSON.parse(String(init.body)) : null]); return answer(status === 200 ? {} : { error: REFUSED }, status); }
    if (String(url).startsWith("/api/teacher/meetings")) return answer({ meetings: [] });
    if (String(url).startsWith("/api/teacher/schedule/lessons")) return answer({ grade: 4, more: false, lessons: [{ contentId: "halves", title: "Halves", subject: "MATH" }, { contentId: "cells", title: "Cells", subject: "SCIENCE" }] });
    return down ? answer({}, 500) : answer(week);
  }));
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
const open = async () => { box = document.body.appendChild(document.createElement("div")); root = createRoot(box); await act(async () => { root.render(<SchedulePage />); }); await settle(); };
const card = (words: string) => [...box.querySelectorAll<HTMLElement>("li.schedule-slot")].find((li) => li.textContent!.includes(words))!;
const button = (scope: HTMLElement, name: string) => [...scope.querySelectorAll("button")].find((b) => b.textContent!.trim() === name);
const press = async (scope: HTMLElement, name: string) => { await act(async () => { button(scope, name)!.click(); }); await settle(); };
const pick = async (label: string, value: string) => { const field = [...box.querySelectorAll("form label")].find((l) => l.firstChild!.textContent === label)!.querySelector<HTMLSelectElement | HTMLInputElement>("select,input")!; await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value); field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true })); }); await settle(); };
const options = (label: string) => [...[...box.querySelectorAll("form label")].find((l) => l.firstChild!.textContent === label)!.querySelectorAll("option")].map((o) => o.value).filter(Boolean);

it("a lesson the teacher may not change stays visible, with a plain reason and no buttons that would be refused", async () => {
  await open();
  expect(card("My lesson").textContent).toMatch(/Mark as taught.*Take off the schedule/);
  expect(card("Their lesson").textContent).not.toMatch(/Mark as taught|Take off the schedule/);
  expect(card("Their lesson").textContent).toContain("Your school's administrator can assign you");
});
it("a refused removal keeps the lesson on the page and says why", async () => {
  await open(); status = 403;
  await press(card("My lesson"), "Take off the schedule");
  expect(card("My lesson")).toBeTruthy();
  expect(box.querySelector("[role=alert]")!.textContent).toContain(REFUSED);
});
it("an accepted removal takes the lesson off the page, and nothing is sent when the teacher says no", async () => {
  await open(); vi.mocked(confirm).mockReturnValueOnce(false);
  await press(card("My lesson"), "Take off the schedule");
  expect(sent).toEqual([]);
  await press(card("My lesson"), "Take off the schedule");
  expect(box.textContent).not.toContain("My lesson");
});
it("a lesson is shown as taught only after the server says yes", async () => {
  await open(); status = 500;
  await press(card("My lesson"), "Mark as taught");
  expect(card("My lesson").textContent).not.toContain("✓ Taught");
  status = 200;
  await press(card("My lesson"), "Mark as taught");
  expect(card("My lesson").textContent).toContain("✓ Taught");
});
it("the form offers only classes the teacher may add to, and never asks for a lesson to be written", async () => {
  await open();
  await press(box, "Add a lesson at another time");
  expect(options("Class")).toEqual(["c-1", "c-2"]);
  await pick("Class", "c-1"); await pick("Subject", "SCIENCE"); await pick("Lesson", "cells"); await pick("Starts at", "14:00");

  await press(box, "Put on the schedule");
  expect(sent).toEqual([["POST", "/api/teacher/schedule", { contentId: "cells", classId: "c-1", scheduledDate: "2027-01-11", startTime: "14:00", endTime: "14:45" }]]);
});

const DAY = [slot("p3", "Period 3 - MATH", "10:15", "11:00"), slot("break", "Morning Break", "9:30", "9:45"), slot("p1", "Period 1 - MATH", "8:00", "8:45"), slot("p2", "Period 2 - MATH", "8:45", "9:30"), slot("not-mine", "Period 4 - ENGLISH", "11:00", "11:45", { mine: false }), slot("tuesday", "Period 1 - CIVICS", "8:00", "8:45", { dayOfWeek: "TUESDAY" })];
it("shows one day in clock order, with each lesson inside its period", async () => {
  week = { ...week, timetable: DAY, items: [lesson("a", "Halves", { startTime: "08:00" }), lesson("b", "No time given")] };
  await open();
  const lines = [...box.querySelectorAll("ol.schedule-list > li")].map((li) => li.textContent!);
  expect(lines.map((line) => line.match(/^\d+:\d+ [AP]M/)?.[0])).toEqual(["8:00 AM", "8:45 AM", "9:30 AM", "10:15 AM"]);
  expect(lines[0]).toMatch(/Math · Grade 4 A · Now.*Halves/);
  expect([lines[1], lines[2]]).toEqual([expect.stringContaining("No lesson set for this time"), expect.stringContaining("Morning Break")]);
  expect(box.textContent).not.toMatch(/MATH|English/);
  expect(box.querySelector("section")!.textContent).toMatch(/Also planned, outside your periods.*No time given/);
});
it("puts a chosen lesson in the period it was chosen for", async () => {
  week = { ...week, timetable: DAY, items: [] };
  await open();
  await press(card("8:45 AMto"), "Choose a lesson");
  expect((box.querySelectorAll("form select")[1] as HTMLSelectElement).value).toBe("MATH");
  await act(async () => { const field = box.querySelectorAll<HTMLSelectElement>("form select")[2]; field.value = "halves"; field.dispatchEvent(new Event("change", { bubbles: true })); });
  await press(box, "Put on the schedule");
  expect(sent[0][2]).toEqual({ contentId: "halves", classId: "c-1", scheduledDate: "2027-01-11", startTime: "8:45", endTime: "9:30", periodNumber: 2 });
  expect(box.querySelector("[role=status]")!.textContent).toBe("Halves is on the schedule for Monday.");
});
it("shows a lesson set on My timetable, and does not offer to mark it as taught", async () => {
  week = { ...week, timetable: DAY, items: [], timetableLessons: [{ timetableId: "p1", date: "2027-01-11", title: "Set on the timetable", contentId: null }] };
  await open();
  expect(card("Set on the timetable").textContent).toContain("8:00 AM");
  expect(button(card("Set on the timetable"), "Mark as taught")).toBeUndefined();
});
it("another day is one press away; a coming lesson cannot be marked as taught yet", async () => {
  week = { ...week, timetable: DAY, items: [lesson("t", "Voting", { scheduledDate: "2027-01-12T00:00:00.000Z", startTime: "08:00" })] };
  await open();
  await press(box, "Tue12");
  expect(card("Voting").textContent).toContain("Civics");
  expect(button(card("Voting"), "Mark as taught")).toBeUndefined();
  await press(box, "Go to today");
  expect(box.querySelector("[aria-pressed=true]")!.textContent).toBe("Mon11");
});
it("opens on Monday at the weekend", async () => {
  vi.setSystemTime(new Date("2027-01-09T10:00:00Z"));
  await open();
  expect(box.querySelector("[aria-pressed=true]")!.textContent).toBe("Mon11");
});
it("a page that could not load says so, and never says the day is empty", async () => {
  down = true;
  await open();
  expect(box.textContent).toContain("Your schedule could not load.");
  expect(box.textContent).not.toMatch(/Nothing is on|has not put classes|No lesson/);
  down = false;
  await press(box, "Try again");
  expect(card("My lesson")).toBeTruthy();
});
it("homework appears only when the server sends it", async () => {
  week = { ...week, items: [lesson("a", "Before homework", { isDelivered: true })] };
  await open();
  expect(card("Before homework").textContent).not.toContain("homework for");
  expect(box.querySelector("a[href$='/homework']")).toBeNull();
  await act(async () => root.unmount()); box.remove();
  week = { ...week, items: [lesson("b", "No homework yet", { isDelivered: true, homework: null }), lesson("c", "Has homework", { isDelivered: true, homework: { id: "h-1", dueAt: "2027-01-13T00:00:00.000Z" } })], homeworkDue: [{ id: "h-2", title: "Due now", className: "Grade 4 A", dueAt: "2027-01-11T00:00:00.000Z" }] };
  await open();
  expect(card("No homework yet").querySelector("a[href='/teacher/schedule/b/homework']")).not.toBeNull();
  expect(card("Has homework").querySelector("a[href='/teacher/homework/h-1']")!.textContent).toBe("Homework due 13 Jan for Has homework");
  expect(box.querySelector("a[href='/teacher/homework/h-2']")!.textContent).toContain("Due now");
});
it.each([[undefined, false], ["true", true]] as const)("the online class (setting %s) is offered only when the setting is on", async (value, shown) => {
  if (value) vi.stubEnv("NEXT_PUBLIC_ENABLE_LIVE_CLASS", value);
  week = { ...week, timetable: [{ id: "slot-1", classId: "c-1", subject: "MATH", dayOfWeek: "MONDAY", periodLabel: "1", startTime: "08:00", endTime: "08:45", room: null, class: { name: "Grade 4 A" } }] };
  await open();
  expect(box.textContent).toContain("08:00".replace(/^0/, ""));
  expect(box.textContent!.includes("online class")).toBe(shown);
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/teacher/meetings"))).toBe(shown);
  vi.unstubAllEnvs();
});
