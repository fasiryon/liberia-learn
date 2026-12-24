// Each lesson sits inside its own period, once, under the period's own subject.
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ classes: vi.fn(), schedule: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { school: { findUnique: async () => ({ timezone: "Africa/Monrovia" }) }, student: { findUnique: async () => ({ id: "s1" }) } } }));
vi.mock("@/lib/student/enrollmentReadModel", () => ({ loadStudentClasses: m.classes }));
vi.mock("@/lib/student/scheduleReadModel", () => ({ loadStudentSchedule: m.schedule }));
import { loadClassSchedule, matchPeriod, periodNumberOf } from "@/lib/student/classes.server";
import { clockRange, describePeriod } from "@/lib/timetable/periodDisplay";

const NOW = new Date("2026-10-09T08:15:00Z");
const slot = (id: string, periodLabel: string, subject: string, startTime: string, endTime: string, room: string | null = null) =>
  ({ id, classId: "c1", dayOfWeek: "FRIDAY", periodLabel, subject, startTime, endTime, room });
const work = (id: string, contentId: string, periodNumber: number | null, startTime: string | null, subject = "MATH") =>
  ({ scheduledWorkId: id, contentId, subject, classId: "c1", scheduledDate: "2026-10-09T00:00:00.000Z", periodNumber, startTime, endTime: null, title: `Title ${contentId}`, action: { kind: "lesson", href: `/student/work/${id}` } });
const today = async () => (await loadClassSchedule({ id: "u", schoolId: "sch", role: "STUDENT" } as any, NOW)).days.find((d) => d.isToday)!;

beforeEach(() => {
  m.classes.mockResolvedValue([{ classId: "c1", className: "Grade 9A", subject: "MATH", grade: 9, teacher: "Mr. Kollie", school: "CHA" }]);
  m.schedule.mockResolvedValue({ periods: [
    slot("p1", "Period 1 - MATH", "MATH", "08:00", "08:45", "Order 1"), slot("p2", "Period 2 - ENGLISH", "LITERACY", "08:45", "09:30", "12"),
    slot("lunch", "Lunch Break", "CIVICS", "12:00", "13:00", "Order 7"), slot("p4", "Period 4 - SOCIAL_STUDIES", "CIVICS", "10:30", "11:15")],
    scheduledWork: [work("w1", "math", 1, "08:00"), work("w1b", "math", 1, "08:00"), work("w1c", "math", 1, "08:00"), work("w2", "eng", 2, "08:45", "ENGLISH")], limits: { truncated: false } });
});

describe("the pupil's day", () => {
  it("puts each lesson inside its period, and the same lesson only once", async () => {
    const day = await today();
    expect(day.periods.map((p) => [p.id, p.links.map((l) => l.href)])).toEqual([["p1", ["/student/work/w1"]], ["p2", ["/student/work/w2"]], ["p4", []], ["lunch", []]]);
    expect(day.otherWork).toEqual([]);
  });
  it("takes the subject from the period, not from the class", async () => {
    expect((await today()).periods.map((p) => [p.periodLabel, p.subject, p.isBreak])).toEqual([["Period 1", "MATH", false], ["Period 2", "ENGLISH", false], ["Period 4", "SOCIAL_STUDIES", false], ["Lunch Break", null, true]]);
  });
  it("shows a real room, never an order number or a room for a break", async () => {
    expect((await today()).periods.map((p) => p.room)).toEqual([null, "12", null, null]);
  });
  it("keeps two different lessons of one period; nothing real is hidden", async () => {
    m.schedule.mockResolvedValue({ ...(await m.schedule()), scheduledWork: [work("w1", "math", 1, "08:00"), work("w9", "other", 1, "08:00")] });
    expect((await today()).periods[0].links).toHaveLength(2);
  });
  it("other work is only what fits no period, once, under its own subject", async () => {
    m.schedule.mockResolvedValue({ ...(await m.schedule()), scheduledWork: [work("w1", "math", 1, "08:00"), work("w1x", "math", null, null), work("a", "sci", 9, null, "SCIENCE"), work("b", "sci", 9, null, "SCIENCE")] });
    expect((await today()).otherWork.map((w) => [w.scheduledWorkId, w.subject])).toEqual([["a", "SCIENCE"]]);
  });
});

describe("period names", () => {
  it("reads the number before a subject, never from a range or a remark", () => {
    expect(["Period 1 - MATH", "Period 1 - Math", "3 - 4", "Period 3 (double)", "Lunch Break"].map(periodNumberOf)).toEqual([1, 1, null, null, null]);
  });
  it("still refuses two periods with the same number", () => {
    const p = (id: string, periodLabel: string) => ({ id, classId: "A", periodLabel, startTime: null });
    expect(matchPeriod({ classId: "A", periodNumber: 1, startTime: null }, [p("a", "Period 1 - MATH"), p("b", "Period 1 - ENGLISH")])).toBeNull();
  });
  it("describes a period in plain parts", () => {
    expect(describePeriod("Period 2 - ENGLISH", "LITERACY")).toEqual({ name: "Period 2", subject: "ENGLISH", isBreak: false });
    expect(describePeriod("Period 2", "LITERACY")).toEqual({ name: "Period 2", subject: "LITERACY", isBreak: false });
    expect(describePeriod("Period 2 - Lab", "SCIENCE")).toEqual({ name: "Period 2 - Lab", subject: "SCIENCE", isBreak: false });
    expect(describePeriod("Morning Break", "CIVICS")).toEqual({ name: "Morning Break", subject: null, isBreak: true });
    expect([clockRange("08:00-08:45"), clockRange("13:45-14:30"), clockRange(null), clockRange("soon")]).toEqual(["8:00 AM – 8:45 AM", "1:45 PM – 2:30 PM", null, "soon"]);
  });
});
