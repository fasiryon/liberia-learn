// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rows: {} as Record<string, any>, calls: [] as Array<[string, any]>, refresh: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: (_t, model: string) => new Proxy({}, { get: (_m, operation: string) => async (args: any) => {
  m.calls.push([`${model}.${operation}`, args]);
  const held = m.rows[`${model}.${operation}`] ?? m.rows[model]; if (held instanceof Error) throw held;
  if (typeof held === "function") return held(args);
  return operation === "count" ? held ?? 0 : operation === "findUnique" ? held ?? null : held ?? [];
} }) }) }));
vi.mock("next-auth", () => ({ getServerSession: async () => null }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); }, useRouter: () => ({ refresh: m.refresh }) }));
vi.mock("@/components/EventCalendar", () => ({ EventCalendar: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
import { AdminHome } from "@/components/staff/AdminHome";
import { AdminClasses } from "@/components/staff/AdminClasses";
import { schoolClasses, schoolHome } from "@/lib/admin/schoolDay";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = new Date("2026-12-07T09:00:00Z"), TODAY = new Date("2026-12-07T00:00:00Z"); // a Monday
const cls = (id: string, teacher: string | null, pupils: string[]) => ({ id, name: `Class ${id}`, subject: "MATH", Teacher: teacher && { name: teacher, email: "t@x" }, teacherAssignments: [], _count: { scheduledWork: 3 },
  enrollments: pupils.map((studentId) => ({ studentId, Student: { user: { name: `Pupil ${studentId}` } } })) });
const mark = (classId: string, status: string, all: number, date = TODAY) => ({ classId, status, date, _count: { _all: all } });
beforeEach(() => {
  m.calls = []; m.refresh.mockReset();
  m.rows = { class: [cls("a", "Mary Pewee", ["p1", "p2"]), cls("b", "John Toe", ["p3"])], school: { name: "Demo School", onboardingStep: 5 }, schoolOnboarding: { completed: true }, "user.count": 6 };
});
const show = async (now = NOW) => { const box = document.createElement("div"); box.innerHTML = renderToStaticMarkup(<AdminHome name="Sam" now={now} home={await schoolHome("s1", now)} />); return box; };
const words = async (now?: Date) => (await show(now)).textContent!.replace(/\s+/g, " ");

describe("the administrator Home", () => {
  it("says attendance is not taken yet, never 0 pupils here", async () => {
    const text = await words();
    expect(text).toContain("Good morning, Sam"); expect(text).toContain("Pupils hereNot taken yet"); expect(text).toContain("Attendance taken0 of 2"); expect(text).toContain("Attendance is not taken yet in 2 classes");
    expect(text).not.toContain("0%");
  });
  it("counts a pupil marked in two classes once, and here in one is enough", async () => {
    m.rows["attendance.findMany"] = [["p1", "PRESENT"], ["p1", "ABSENT"], ["p2", "EXCUSED"], ["p3", "ABSENT"]].map(([studentId, status]) => ({ studentId, status }));
    m.rows["attendance.groupBy"] = [mark("a", "PRESENT", 1), mark("a", "EXCUSED", 1), mark("b", "ABSENT", 1)];
    const text = await words();
    expect(text).toContain("Pupils here1of 3 marked so far. 2 away, 1 with a reason."); expect(text).toContain("Attendance is taken in every class today.");
  });
  it("puts a class with no teacher first", async () => {
    m.rows.class = [cls("a", "Mary Pewee", ["p1"]), cls("b", null, ["p3"])];
    const box = await show();
    expect(box.querySelector("#first-heading")!.textContent).toBe("Class b has no teacher"); expect(box.querySelector('[aria-labelledby="classes-heading"] li')!.textContent).toContain("Class b"); expect(box.textContent).not.toMatch(/on track/i);
  });
  it("does not ask for attendance at the weekend", async () => { const text = await words(new Date("2026-12-06T09:00:00Z")); expect(text).not.toContain("Attendance not taken"); expect(text).toContain("There is no attendance to take today."); });
  it("one part that fails says so, and the others still show", async () => {
    m.rows.attendance = new Error("down"); m.rows.message = new Error("down");
    const text = await words();
    expect(text).toContain("Pupils hereNot known"); expect(text).toContain("Attendance takenNot known"); expect(text).toContain("Today's attendance could not load"); expect(text).toContain("Some of this could not be checked."); expect(text).not.toContain("Nothing needs your decision"); expect(text).toContain("Teachers6");
  });
  it("does not say there are no classes when they could not load", async () => { m.rows.class = new Error("down"); const text = await words(); expect(text).toContain("Your classes could not load"); expect(text).not.toContain("Add your first class"); expect(text).toContain("Lessons taughtNot known"); });
  it("a real 0% is still shown, and a day with none is not", async () => {
    m.rows["attendance.groupBy"] = [mark("a", "ABSENT", 4, new Date("2026-12-04T00:00:00Z"))];
    const days = [...(await show()).querySelectorAll(".admin-week li")].map((row) => row.textContent);
    expect(days).toEqual(["Not takenMon", "Not takenTue", "Not takenWed", "Not takenThu", "0%Fri"]);
  });
  it("lists only what waits for the school", async () => {
    m.rows["message.count"] = 1; m.rows["inviteToken.count"] = 2;
    const text = await words(); expect(text).toContain("1 message to check"); expect(text).toContain("2 invites not used yet");
  });
  it("every read names this school or its own classes and pupils", async () => {
    await schoolHome("s1", NOW);
    for (const [name, { where }] of m.calls) expect([name, JSON.stringify(where)]).toEqual([name, expect.stringMatching(name.startsWith("studentMastery") ? /"studentId":\{"in":\["p1","p2","p3"\]\}/ : name.startsWith("school.") ? /"id":"s1"/ : /"schoolId":"s1"/)]);
  });
});

describe("the classes of a school", () => {
  it("gives an average only from assessed work, and attendance only when it was taken", async () => {
    m.rows.studentMasteryProfile = [{ studentId: "p1", subject: "MATH", currentScore: 0.4, masteryState: "DECAYING", proficiencyState: "PROFICIENT" }, { studentId: "p1", subject: "SCIENCE", currentScore: 0.8, masteryState: "STABLE", proficiencyState: "PROFICIENT" }];
    m.rows["attendance.groupBy"] = [mark("a", "LATE", 3, new Date("2026-12-01T00:00:00Z")), mark("a", "ABSENT", 1, new Date("2026-12-01T00:00:00Z"))];
    const work = await schoolClasses("s1", NOW);
    expect(work.classes.map((row) => [row.average, row.attendance30, row.markedToday])).toEqual([[40, 75, 0], [null, null, 0]]);
    expect(work.assessed).toBe(1); expect(work.findingItHard).toEqual([expect.objectContaining({ name: "Pupil p1", why: "Results are going down" })]);
  });
  it("keeps a pupil's results in two subjects apart", async () => {
    m.rows.class = [cls("maths", "Mary Pewee", ["p1"]), { ...cls("english", "John Toe", ["p1"]), subject: "LITERACY" }, { ...cls("civics", "Ann Kollie", ["p1"]), subject: "CIVICS" }];
    m.rows.studentMasteryProfile = [{ studentId: "p1", subject: "MATH", currentScore: 0.9, masteryState: "MASTERED", proficiencyState: "PROFICIENT" }, { studentId: "p1", subject: "LITERACY", currentScore: 0.3, masteryState: "DEVELOPING", proficiencyState: "BELOW_PROFICIENT" }];
    const work = await schoolClasses("s1", NOW);
    expect(work.classes.map((row) => row.average)).toEqual([90, 30, null]); expect(work.findingItHard).toEqual([expect.objectContaining({ className: "Class english", subject: "LITERACY" })]);
  });
  it("names no class for a result in a subject the pupil has no class in", async () => {
    m.rows.studentMasteryProfile = [{ studentId: "p1", subject: "SCIENCE", currentScore: 0.3, masteryState: "DEVELOPING", proficiencyState: "BELOW_PROFICIENT" }];
    expect((await schoolClasses("s1", NOW)).findingItHard).toEqual([expect.objectContaining({ name: "Pupil p1", className: null, subject: "SCIENCE" })]); expect(await words()).not.toContain("null");
  });
  it("shows a teacher given through the assignments page", async () => { m.rows.class = [{ ...cls("a", null, []), teacherAssignments: [{ teacher: { name: "Ann Kollie", email: "a@x" } }] }]; expect((await schoolClasses("s1", NOW)).classes[0].teacher).toBe("Ann Kollie"); });
});

describe("adding a class", () => {
  let root: Root, box: HTMLElement;
  beforeEach(() => { box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
  afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });
  const type = (field: Element, value: string) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value); field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true })); };
  const press = (name: string) => act(async () => [...box.querySelectorAll("button")].find((row) => row.textContent === name)!.click());
  const fill = async () => { await act(async () => root.render(<AdminClasses classes={[]} schoolDay />)); await press("Add a class"); await act(async () => { type(box.querySelector("input")!, "Grade 7 B"); }); await act(async () => { type(box.querySelector("select")!, "SCIENCE"); }); };

  it("starts empty and sends what was typed", async () => {
    const send = vi.fn(async (..._args: any[]) => new Response("{}", { status: 201 })); vi.stubGlobal("fetch", send);
    await act(async () => root.render(<AdminClasses classes={[]} schoolDay />)); await press("Add a class"); expect(box.querySelector("input")!.value).toBe(""); await press("Close");
    await fill(); await press("Add this class");
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual({ name: "Grade 7 B", subject: "SCIENCE", gradeLevel: null }); expect(box.textContent).toContain("Grade 7 B was added."); expect(m.refresh).toHaveBeenCalled();
  });
  it("keeps the words when it fails", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 })); await fill(); await press("Add this class");
    expect(box.textContent).toContain("The class was not added."); expect(box.querySelector("input")!.value).toBe("Grade 7 B");
  });
});
