// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  scheduledWork: { findMany: vi.fn() }, enrollment: { groupBy: vi.fn(async () => []) }, homework: { findMany: vi.fn(async (): Promise<unknown[]> => []) }, teacherAction: { findMany: vi.fn(async () => []) }, teacherAssignment: { findMany: vi.fn(async () => []) }, class: { findUnique: vi.fn(async () => ({ schoolId: "s-1", teacherId: "t-1" })) },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ requireRole: vi.fn(async () => ({ id: "t-1", role: "TEACHER", schoolId: "s-1" })) }));
vi.mock("@/lib/records/schoolOperations", () => ({ listTeacherScheduleForUser: vi.fn(async () => ({ classes: [{ id: "c-1", name: "Grade 4 A" }], timetable: [] })) }));
vi.mock("@/lib/serverFlags", () => ({ isAbBlockSchedulingEnabled: () => false, isAssignmentLessonLinkageEnabled: () => false, isVirtualLabsEnabled: () => false, isDeliveryComplianceReportingEnabled: () => false }));
import SchedulePage from "@/app/teacher/schedule/page";
import { GET } from "@/app/api/teacher/schedule/route";
import NewHomeworkForm from "@/app/teacher/homework/new/NewHomeworkForm";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, box: HTMLElement;
beforeEach(() => { box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
/** The page opens on today, so today is the Monday of these lessons. */
const onMonday = () => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-01-11T12:00:00Z")); };
const homeworkLinks = () => [...box.querySelectorAll("a")].filter((a) => /homework/.test(a.getAttribute("href")!)).map((a) => [a.textContent, a.getAttribute("href")]);

describe("the lessons of a school day", () => {
  it("the server sends the saved class time", async () => {
    db.scheduledWork.findMany.mockResolvedValue([{
      id: "sw-1", classId: "c-1", contentId: "L1", scheduledDate: new Date("2027-01-11T00:00:00Z"), startTime: "09:30", endTime: "10:15", periodNumber: 3,
      content: { contentId: "L1", subject: "MATH", payload: { title: "Halves" } }, progress: [],
    }]);
    const { NextRequest } = await import("next/server");
    const body = await (await GET(new NextRequest("http://localhost/api/teacher/schedule"), {} as never)).json();
    expect(body.items[0]).toMatchObject({ startTime: "09:30", endTime: "10:15", periodNumber: 3, homework: null });
  });

  it("the server sends the homework of each lesson, and the week's homework on its due day, for these classes only", async () => {
    db.scheduledWork.findMany.mockResolvedValue([{ id: "sw-1", classId: "c-1", contentId: "L1", scheduledDate: new Date("2027-01-11T00:00:00Z"), content: { contentId: "L1", subject: "MATH", payload: { title: "Halves" } }, progress: [] }]);
    const row = (id: string, scheduledWorkId: string | null, due: string | null) => ({ id, title: "Homework: " + id, classId: "c-1", scheduledWorkId, dueAt: due && new Date(due) });
    db.homework.findMany.mockResolvedValueOnce([row("h1", "sw-1", "2027-01-20T23:59:59Z"), row("h2", null, "2027-01-15T23:59:59Z")]);
    const { NextRequest } = await import("next/server");
    const body = await (await GET(new NextRequest("http://localhost/api/teacher/schedule?weekOf=2027-01-11"), {} as never)).json();
    expect(db.homework.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ classId: { in: ["c-1"] } }), select: { id: true, title: true, classId: true, scheduledWorkId: true, dueAt: true } }));
    expect(body.items[0].homework).toEqual({ id: "h1", dueAt: "2027-01-20T23:59:59.000Z" });
    expect(body.homeworkDue).toEqual([{ id: "h2", title: "Homework: h2", className: "Grade 4 A", dueAt: "2027-01-15T23:59:59.000Z" }]);
  });

  it("a lesson has only a short homework button, and homework stands on its due day", async () => {
    const lesson = (id: string, isDelivered: boolean, homework: unknown) => ({ id, classId: "c-1", className: "Grade 4 A", contentId: id, title: "Lesson " + id, subject: "MATH", scheduledDate: "2027-01-11T00:00:00.000Z", completedCount: 0, totalStudents: 1, isDelivered, homework });
    onMonday();
    const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("meetings") ? { meetings: [] } : {
      items: [lesson("a", false, null), lesson("b", true, null), lesson("c", true, { id: "h1", dueAt: "2027-01-20T23:59:59.000Z" })], classes: [], timetable: [], weekStart: "2027-01-11T00:00:00.000Z",
      homeworkDue: [{ id: "h2", title: "Homework: Halves", className: "Grade 4 A", dueAt: "2027-01-15T23:59:59.000Z" }],
    } }));
    vi.stubGlobal("fetch", fetcher);
    await act(async () => root.render(<SchedulePage />));
    expect(homeworkLinks()).toEqual([
      ["Give homework", "/teacher/schedule/b/homework"], ["Homework due 20 Jan for Lesson c", "/teacher/homework/h1"],
    ]);
    expect(box.textContent).not.toContain("Homework: Halves");
    await act(async () => box.querySelector<HTMLButtonElement>('[aria-label^="Friday 15 January"]')!.click());
    expect(homeworkLinks()).toEqual([["Homework: HalvesGrade 4 A", "/teacher/homework/h2"]]);
    expect(fetcher.mock.calls.some(([url]) => url.includes("/homework"))).toBe(false);
  });

  it("the page shows each lesson's time, in the order of the day, and says when a time is missing", async () => {
    const lesson = (id: string, title: string, startTime: string | null, endTime: string | null, periodNumber: number | null) =>
      ({ id, classId: "c-1", className: "Grade 4 A", contentId: id, title, subject: "MATH", scheduledDate: "2027-01-11T00:00:00.000Z", completedCount: 0, totalStudents: 1, startTime, endTime, periodNumber });
    onMonday();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("meetings") ? { meetings: [] } : {
      items: [lesson("a", "Untimed", null, null, null), lesson("b", "Afternoon", "13:00", "13:45", null), lesson("c", "Morning", "08:00", "08:45", 1)],
      classes: [], timetable: [], weekStart: "2027-01-11T00:00:00.000Z",
    } })));
    await act(async () => root.render(<SchedulePage />));
    const text = box.textContent!;
    const times = [...box.querySelectorAll(".schedule-list .home-time")].map((time) => time.textContent);
    expect(times).toEqual(["8:00 AMto 8:45 AM", "1:00 PMto 1:45 PM", "No time set"]);
    expect(text).toContain("Period 1");
    expect(text.indexOf("Morning")).toBeLessThan(text.indexOf("Afternoon"));
    expect(text.indexOf("Afternoon")).toBeLessThan(text.indexOf("Untimed"));
  });

  it("every box on the new homework form has a name a screen reader can say", async () => {
    await act(async () => root.render(<NewHomeworkForm classes={[{ id: "c-1", name: "Grade 4 A" }]} />));
    const boxes = [...box.querySelectorAll<HTMLInputElement>("input,select,textarea")];
    expect(boxes).toHaveLength(5);
    expect(boxes.filter((field) => !field.labels?.length).map((field) => field.name)).toEqual([]);
  });
});
