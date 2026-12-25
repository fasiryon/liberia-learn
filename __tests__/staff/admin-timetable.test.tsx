// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Page from "@/app/admin/timetable/page";
import { timetableRows, type TimetableEntry } from "@/lib/timetable/schoolTimetable";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const entry = (id: string, periodLabel: string, startTime: string | null, endTime: string | null, extra: Partial<TimetableEntry> = {}): TimetableEntry =>
  ({ id, classId: "c1", teacherId: "t1", subject: "MATH", dayOfWeek: "MONDAY", periodLabel, startTime, endTime, room: null, teacher: { name: "Mary Pewee" }, class: { name: "Grade 7" }, ...extra });
const ROWS = [entry("b", "Morning Break", "9:30", "9:45"), entry("p2", "Period 2 - SOCIAL_STUDIES", "9:45", "10:30"), entry("p1", "Period 1", "8:00", "8:45"), entry("x", "Period 9", null, null), entry("o", "Period 1", "08:00", "08:45", { classId: "c2", teacherId: "t2", dayOfWeek: "TUESDAY", class: { name: "Grade 8" }, teacher: { name: "John Toe" } })];
const ANSWER = { timetable: ROWS, teachers: [{ id: "t1", name: "Mary Pewee" }, { id: "t2", name: "John Toe" }], classes: [{ id: "c1", name: "Grade 7", subject: "MATH" }, { id: "c2", name: "Grade 8", subject: "SCIENCE" }] };

it("rows follow the clock: a break sits in its place, one time is one row, and no time comes last", () => {
  expect(timetableRows(ROWS).map((row) => [row.name, row.entries.length])).toEqual([["Period 1", 2], ["Morning Break", 1], ["Period 2", 1], ["Period 9", 1]]);
});

describe("the administrator Timetable page", () => {
  let root: Root, box: HTMLElement, sent: Array<{ method: string; body: any }>, status: number;
  const start = async (answer: unknown = ANSWER, first = 200) => {
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      if (!init?.method) return new Response(JSON.stringify(answer), { status: first });
      sent.push({ method: init.method, body: JSON.parse(String(init.body)) }); return new Response("{}", { status });
    });
    await act(async () => root.render(<Page />));
  };
  const button = (name: string) => [...box.querySelectorAll("button")].find((row) => row.textContent!.startsWith(name))!;
  const press = (name: string) => act(async () => button(name).click());
  const field = (name: string) => [...box.querySelectorAll("label")].find((row) => row.textContent!.startsWith(name))!.querySelector("input,select") as HTMLInputElement;
  const fill = (name: string, value: string) => act(async () => { const target = field(name); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), "value")!.set!.call(target, value); target.dispatchEvent(new Event(target.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
  beforeEach(() => { sent = []; status = 200; box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
  afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

  it("names subjects for people and shows one class when asked", async () => {
    await start(); expect(box.textContent).toContain("Social Studies"); expect(box.textContent).not.toContain("SOCIAL_STUDIES"); expect(box.textContent).toContain("John Toe");
    await fill("Show", "class:c1"); expect(box.querySelector("table")!.textContent).not.toContain("John Toe");
  });
  it("adds a period with what was typed", async () => {
    await start(); await press("Add a period"); await fill("Class", "c2"); expect(field("Subject").value).toBe("SCIENCE");
    await fill("Teacher", "t2"); await fill("Period name", "Period 3"); await fill("Starts", "10:30"); await fill("Ends", "11:15"); await press("Save");
    expect(sent).toEqual([{ method: "POST", body: { classId: "c2", teacherId: "t2", subject: "SCIENCE", dayOfWeek: "MONDAY", periodLabel: "Period 3", startTime: "10:30", endTime: "11:15", room: null } }]);
    expect(box.textContent).toContain("The timetable is saved.");
  });
  it("keeps the words when it is refused, and sends nothing when the times are the wrong way round", async () => {
    status = 500; await start(); await press("Math"); expect(field("Starts").value).toBe("08:00");
    await fill("Ends", "07:00"); await press("Save"); expect(sent).toEqual([]); expect(box.textContent).toContain("The end time must be after the start time.");
    await fill("Ends", "09:00"); await press("Save"); expect(sent[0]).toMatchObject({ method: "PATCH", body: { timetableId: "p1", endTime: "09:00" } }); expect(box.textContent).toContain("This was not saved."); expect(field("Ends").value).toBe("09:00");
  });
  it("a new subject replaces the one held in an older label", async () => { await start(); await press("Social Studies"); await fill("Subject", "ARTS"); await press("Save"); expect(sent[0].body).toMatchObject({ subject: "ARTS", periodLabel: "Period 2" }); });
  it("takes a period off only after a yes", async () => {
    await start(); await press("Math"); vi.stubGlobal("confirm", () => false); await press("Take it off"); expect(sent).toEqual([]);
    vi.stubGlobal("confirm", () => true); await press("Take it off"); expect(sent).toEqual([{ method: "DELETE", body: { timetableId: "p1" } }]);
  });
  it("does not say the timetable is empty when it could not load", async () => { await start({}, 500); expect(box.textContent).toContain("The timetable could not load."); expect(box.textContent).not.toContain("is empty"); });
});
