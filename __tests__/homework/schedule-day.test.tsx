// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  scheduledWork: { findMany: vi.fn() }, enrollment: { groupBy: vi.fn(async () => []) }, teacherAction: { findMany: vi.fn(async () => []) },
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
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe("the lessons of a school day", () => {
  it("the server sends the saved class time", async () => {
    db.scheduledWork.findMany.mockResolvedValue([{
      id: "sw-1", classId: "c-1", contentId: "L1", scheduledDate: new Date("2027-01-11T00:00:00Z"), startTime: "09:30", endTime: "10:15", periodNumber: 3,
      content: { contentId: "L1", subject: "MATH", payload: { title: "Halves" } }, progress: [],
    }]);
    const { NextRequest } = await import("next/server");
    const body = await (await GET(new NextRequest("http://localhost/api/teacher/schedule"), {} as never)).json();
    expect(body.items[0]).toMatchObject({ startTime: "09:30", endTime: "10:15", periodNumber: 3 });
  });

  it("the page shows each lesson's time, in the order of the day, and says when a time is missing", async () => {
    const lesson = (id: string, title: string, startTime: string | null, endTime: string | null, periodNumber: number | null) =>
      ({ id, classId: "c-1", className: "Grade 4 A", contentId: id, title, subject: "MATH", scheduledDate: "2027-01-11T00:00:00.000Z", completedCount: 0, totalStudents: 1, startTime, endTime, periodNumber });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("meetings") ? { meetings: [] } : {
      items: [lesson("a", "Untimed", null, null, null), lesson("b", "Afternoon", "13:00", "13:45", null), lesson("c", "Morning", "08:00", "08:45", 1)],
      classes: [], timetable: [], weekStart: "2027-01-11T00:00:00.000Z",
    } })));
    await act(async () => root.render(<SchedulePage />));
    const text = box.textContent!;
    expect(text).toContain("08:00 - 08:45"); expect(text).toContain("Period 1"); expect(text).toContain("13:00 - 13:45"); expect(text).toContain("No class time set");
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
