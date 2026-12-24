// @vitest-environment jsdom
// Teacher Home: what is now, what waits, who needs help. Only real numbers, and "not known" when they are not.
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ usePathname: () => "/teacher/dashboard", useRouter: () => ({ push: () => {}, replace: () => {} }) }));
import TeacherHomePage from "@/app/teacher/dashboard/page";
import { StaffShell } from "@/components/staff/StaffShell";
import { homeDay, minutes, schoolClock, type HomeLesson, type HomePeriod } from "@/lib/teacher/homeDay";
import { stepsForRole } from "@/lib/tours/roleTours";

const period = (id: string, label: string, startTime: string | null, endTime: string | null, extra: Partial<HomePeriod> = {}): HomePeriod => ({ id, classId: "g7", className: "Grade 7", periodLabel: label, subject: "MATH", startTime, endTime, assignment: null, ...extra });
const lesson = (id: string, title: string, extra: Partial<HomeLesson> = {}): HomeLesson => ({ id, classId: "g7", className: "Grade 7", contentId: `c-${id}`, title, periodNumber: null, startTime: null, ...extra });
const day = [period("p3", "Period 3", "10:15", "11:00"), period("break", "Morning Break", "9:30", "9:45"), period("p1", "Period 1 - MATH", "8:00", "8:45"), period("p2", "Period 2", "8:45", "9:30")];

describe("the day", () => {
  it("runs in clock order, with the break where it belongs", () => {
    expect(homeDay(day, [], 500).rows.map((row) => row.id)).toEqual(["p1", "p2", "break", "p3"]);
  });
  it.each<[string, string | null, string | null]>([["07:30", "p1", "later"], ["08:00", "p1", "now"], ["08:45", "p2", "now"], ["09:35", "p3", "later"], ["11:00", null, null]])("at %s the main class is %s", (time, id, state) => {
    const main = homeDay(day, [], minutes(time)!).main;
    expect([main?.id ?? null, main?.state ?? null]).toEqual([id, state]);
  });
  it("finds a lesson by its slot, its time or its period number, and only in its own class", () => {
    const set = period("p1", "Period 1", "8:00", "8:45", { assignment: { title: "Set on the timetable", contentId: null } });
    expect(homeDay([set], [], 0).rows[0].lesson?.title).toBe("Set on the timetable");
    expect(homeDay([period("p1", "Period 1", "8:00", "8:45")], [lesson("a", "By time", { startTime: "08:00", periodNumber: 6 })], 0).rows[0].lesson?.title).toBe("By time");
    expect(homeDay([period("p2", "Period 2", "8:45", "9:30")], [lesson("a", "By number", { periodNumber: 2 })], 0).rows[0].lesson?.title).toBe("By number");
    const other = homeDay([period("p2", "Period 2", "8:45", "9:30")], [lesson("a", "Another class", { classId: "g8", periodNumber: 2 })], 0);
    expect([other.rows[0].lesson, other.otherLessons.length, other.withoutLesson]).toEqual([null, 1, 1]);
  });
  it("counts classes with no lesson only while they are still to come, and never a break", () => {
    expect([0, 530, 600, 700].map((clock) => homeDay(day, [], clock).withoutLesson)).toEqual([3, 2, 1, 0]);
  });
  it("does not guess when a period has no times", () => {
    const { rows, main } = homeDay([period("p1", "Period 1", null, null)], [], 500);
    expect([rows[0].state, main]).toEqual(["unknown", null]);
  });
  it("uses the school's clock", () => { expect(schoolClock(new Date("2026-12-07T08:20:00Z"))).toBe(500); });
});

const report = (over: Record<string, unknown> = {}) => ({ classId: "g7", className: "Grade 7", subject: "MATH", studentCount: 44, lessonCount: 13, lessonsTaught: 8, averageQuizScore: null, findingItHard: [], notStartedOrAway: [], ...over });
const base = { assignmentsPendingGrading: 6, labsPendingReview: 0, classPerformance: [report()], classesWithoutLesson: [], attendanceMarkedToday: {}, todayLessons: [lesson("w1", "Area and perimeter", { startTime: "08:00" })], classes: [{ id: "g7", name: "Grade 7", gradeLevel: 7 }], teacherAlerts: [], teacherName: "Mary Pewee", schoolCode: "CHA", schoolName: "Demo School", schoolId: "s1" };
let answers: Record<string, unknown>, root: Root, host: HTMLDivElement;
beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-07T08:20:00Z"), toFake: ["Date"] });
  answers = { "/api/teacher/waec-readiness": { studentCount: 0, subjects: [] }, "/api/teacher/dashboard": base, "/api/teacher/timetable/today": { periods: day }, "/api/guardian/messages": [{ read: false, fromRole: "guardian" }, { read: true, fromRole: "guardian" }, { read: false, fromRole: "teacher" }] };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { const key = String(url).split("?")[0]; return key in answers && answers[key] === null ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(answers[key] ?? {}), { status: 200 }); }));
});
afterEach(() => { act(() => root?.unmount()); host?.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function open(home: Record<string, unknown> = {}) {
  if (answers["/api/teacher/dashboard"]) answers["/api/teacher/dashboard"] = { ...base, ...home };
  host = document.body.appendChild(document.createElement("div")); const page = root = createRoot(host);
  await act(async () => page.render(<StaffShell role="teacher" name="Mary Pewee" schoolName="Demo School" platform={false}><TeacherHomePage /></StaffShell>));
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  return host.querySelector<HTMLElement>(".home")!;
}
const box = (el: HTMLElement, heading: string) => [...el.querySelectorAll<HTMLElement>("section")].find((section) => section.querySelector("h2")?.textContent === heading)!;

describe("Home", () => {
  it("opens on the class being taught, with its register and its lesson", async () => {
    const now = box(await open(), "Area and perimeter");
    expect(now.textContent).toContain("Now · 8:00 AM – 8:45 AM · Grade 7"); expect(now.textContent).toContain("44 pupils. Attendance is not taken yet.");
    expect([...now.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Take attendance", "/teacher/attendance?classId=g7"], ["Open lesson", "/teacher/lesson/c-w1"]]);
  });
  it.each<[string, unknown, string]>([["taken", { g7: 44 }, "Attendance is taken."], ["half filled", { g7: 12 }, "Attendance: 12 marked, 32 not marked yet."], ["not readable", null, "It is not known if attendance was taken."]])("says when the register is %s", async (_name, attendanceMarkedToday, words) => {
    expect(box(await open({ attendanceMarkedToday }), "Area and perimeter").textContent).toContain(words);
  });
  it("offers no register for a class that belongs to another teacher", async () => {
    const now = box(await open({ classPerformance: [] }), "Area and perimeter");
    expect(now.textContent).not.toMatch(/attendance|pupils/i);
  });
  it("counts what waits, and nothing else", async () => {
    const waiting = box(await open({ teacherAlerts: [{}, {}] }), "Waiting for you");
    expect([...waiting.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["6pieces of work to mark", "/teacher/assignments/grading"], ["1new message from parents", "/teacher/messages"], ["2classes still to come today with no lesson", "/teacher/schedule"], ["2alerts to look at", "/teacher/alerts"]]);
  });
  it("shows no number at all when nothing could be read", async () => {
    for (const key of ["/api/teacher/dashboard", "/api/teacher/timetable/today", "/api/guardian/messages"]) answers[key] = null;
    const el = await open(); const waiting = box(el, "Waiting for you");
    expect([...waiting.querySelectorAll("b")].map((b) => b.textContent)).toEqual(["Not known", "Not known", "Not known"]);
    expect(el.textContent).toContain("Your classes could not load. Nothing here is shown as zero."); expect(el.textContent).toContain("Your timetable could not load");
    expect(el.textContent).not.toMatch(/\b0\b/);
  });
  it("keeps hard work apart from no work", async () => {
    const pupil = (name: string, extra: object) => ({ studentId: name, name, profileHref: `/teacher/students/${name}`, ...extra });
    const el = await open({ classPerformance: [report({ averageQuizScore: 50, findingItHard: [pupil("Ama", { averageQuizScore: 42, attemptCount: 3 })], notStartedOrAway: [pupil("Kou", { daysSinceActivity: null }), pupil("Joe", { daysSinceActivity: 9 })] })] });
    expect(box(el, "Finding it hard").textContent).toContain("Ama42% on average in 3 quizzes · Grade 7"); expect(box(el, "Finding it hard").textContent).not.toContain("Kou");
    expect(box(el, "Not started or away").textContent).toContain("KouHas not started any lesson yet · Grade 7"); expect(box(el, "Not started or away").textContent).toContain("JoeNo work for 9 days · Grade 7");
  });
  it("does not say all is well when no work was marked", async () => {
    expect(box(await open(), "Finding it hard").textContent).toContain("Not enough work yet.");
  });
  it("shows lessons taught from the teacher's own marks", async () => {
    const el = await open({ classPerformance: [report(), report({ classId: "g8", className: "Grade 8", lessonCount: 0, lessonsTaught: 0 })] });
    expect(box(el, "My classes").textContent).toContain("8 of 13 lessons so far marked as taught"); expect(box(el, "My classes").textContent).toContain("no lesson due yet");
  });
  it("has one bell, and every stop of the teacher tour", async () => {
    const el = await open();
    expect(el.querySelectorAll('button[aria-label^="Notifications"], [data-testid=alert-bell-button]')).toHaveLength(1);
    for (const step of stepsForRole("teacher")) expect(el.querySelectorAll(step.selector), step.selector).toHaveLength(1);
  });
  it("does not claim to save a draft plan", () => { expect(readFileSync("components/teacher/WeeklyPlan.tsx", "utf8")).toContain("It is not saved"); });
});

describe("More and Account", () => {
  it.each([".pdv2-nav-more details", ".staff-account"])("%s closes on a tap outside and on Escape", async (selector) => {
    await open(); const menu = host.querySelector<HTMLDetailsElement>(selector)!;
    menu.open = true; menu.querySelector("a")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); expect(menu.open).toBe(true);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); expect(menu.open).toBe(false);
    menu.open = true; document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.open).toBe(false); expect(document.activeElement).toBe(menu.querySelector("summary"));
  });
});
