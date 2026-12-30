// @vitest-environment jsdom
/** Homework beside assignments: a student's own list, Today, and the gradebook. One reader: lib/homework/classWork.ts. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: {} as any, homework: [] as any[], assignments: [] as any[] }));
vi.mock("@/lib/auth", () => ({ authOptions: {}, requireRole: vi.fn(async () => h.user), requireUser: vi.fn(async () => h.user) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => ({ user: h.user })) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/student/today", redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("@/lib/assignments/targeting", () => ({ listAssignmentTargeting: async () => new Map(), isAssignmentVisibleToStudent: () => true }));
vi.mock("@/lib/events/logLearningEvent", () => ({ logLearningEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/hooks/useVisibleInterval", () => ({ useVisibleInterval: (run: () => void) => { const React = require("react"); React.useEffect(() => { run(); }, []); } }));
vi.mock("@/lib/lesson-offline-cache", () => ({ isLessonCached: vi.fn(async () => false) }));
vi.mock("@/lib/offline-queue", () => ({ getQueue: async () => [], subscribeToQueueChanges: () => () => {} }));
vi.mock("@/components/LiveSessionBanner", () => ({ LiveSessionBanner: () => null }));
vi.mock("@/components/AnnouncementBanner", () => ({ AnnouncementBanner: () => null }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/LanguageSelector", () => ({ LanguageSelector: () => null }));

const CLASSES: Record<string, any> = {
  mine: { id: "mine", name: "4A Maths", subject: "MATH", schoolId: "s-1", teacherId: "t-1", students: ["st-1", "st-2"] },
  other: { id: "other", name: "4B Maths", subject: "MATH", schoolId: "s-1", teacherId: "t-2", students: ["st-9"] },
  abroad: { id: "abroad", name: "Elsewhere", subject: "MATH", schoolId: "s-2", teacherId: "t-3", students: ["st-1"] },
};
// Applies only the filters it is given: a query that forgets the school or the class returns other people's homework.
const inScope = (row: any, where: any = {}) => {
  const c = CLASSES[row.classId], w = where.Class ?? {};
  return (!where.id || where.id === row.id) && (!where.classId || (where.classId.in ? where.classId.in.includes(c.id) : where.classId === c.id)) &&
    (!w.schoolId || w.schoolId === c.schoolId) && (!w.enrollments || c.students.includes(w.enrollments.some.studentId));
};
const full = (row: any, sub?: any) => ({ ...row, Class: { ...CLASSES[row.classId], School: { name: "School" } }, submissions: row.submissions.filter((s: any) => !sub?.where?.studentId || (sub.where.studentId.in ? sub.where.studentId.in.includes(s.studentId) : sub.where.studentId === s.studentId)) });
vi.mock("@/lib/db", () => ({ prisma: {
  student: { findUnique: async () => ({ id: "st-1", enrollments: [{ classId: "mine" }] }), findFirst: async () => ({ id: "st-1" }) },
  homework: {
    findMany: async ({ where, select, include }: any = {}) => h.homework.filter((r) => inScope(r, where)).map((r) => full(r, (select ?? include)?.submissions)),
    findFirst: async ({ where, include }: any) => { const r = h.homework.find((x) => inScope(x, where)); return r ? full(r, include?.submissions) : null; },
  },
  class: {
    findMany: async () => [CLASSES.mine], findFirst: async ({ where }: any) => (where.id === "mine" ? CLASSES.mine : null),
  },
  enrollment: { findMany: async () => [{ Student: { id: "st-1", user: { name: "Musu" } } }, { Student: { id: "st-2", user: { name: "Flomo" } } }] },
  assignment: { findMany: async () => h.assignments },
  assignmentSubmission: { findMany: async () => [{ id: "as-1", studentId: "st-1", assignmentId: "a-1", score: 40, gradedAt: new Date(), gradedBy: "t-1", feedback: null, aiGrade: null, teacherApproved: true, autoReleasedAt: null }] },
} }));

import { GET as ASSIGNMENTS } from "@/app/api/student/assignments/route";
import { GET as ONE } from "@/app/api/homework/[id]/route";
import { GET as GRADEBOOK } from "@/app/api/teacher/gradebook/route";
import { GET as EXPORT } from "@/app/api/teacher/gradebook/export/route";
import StudentHomeworkList from "@/app/student/homework/page";
import GradebookPage from "@/app/teacher/gradebook/page";
import { StudentShellV2 } from "@/components/student/StudentShellV2";
import { TodayV2 } from "@/components/student/TodayV2";

const PAST = new Date("2026-01-05T23:59:59Z"), FUTURE = new Date("2099-01-05T23:59:59Z");
const hw = (id: string, over: any = {}) => ({ id, classId: "mine", title: id, dueAt: FUTURE, createdAt: new Date("2026-01-01"), scheduledWorkId: null, contentId: null, instructions: null, questions: ["1/2 + 1/4?"], submissions: [], ...over });
const sent = (studentId: string, over: any = {}) => ({ id: `${studentId}-s`, studentId, submittedAt: new Date("2026-01-04"), teacherScore: null, aiScore: 97, aiReviewed: false, ...over });
const read = async (res: Response) => ({ status: res.status, body: await res.json() });

let root: Root | null = null, box: HTMLElement;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  h.user = { id: "u-1", role: "STUDENT", schoolId: "s-1", name: "Musu" };
  h.assignments = [{ id: "a-1", title: "Reading", points: 100, dueAt: null, createdAt: new Date("2026-01-01"), classId: "mine", Class: CLASSES.mine, submissions: [] }];
  h.homework = [
    hw("late", { dueAt: PAST }), hw("open"), hw("handed", { dueAt: PAST, submissions: [sent("st-1")] }),
    hw("marked", { submissions: [sent("st-1", { teacherScore: 0 }), sent("st-2", { teacherScore: 80 })] }), hw("second", { submissions: [sent("st-1", { teacherScore: 50 })] }),
    hw("otherClass", { classId: "other" }), hw("otherSchool", { classId: "abroad" }),
  ];
  box = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = null; box.remove(); vi.unstubAllGlobals(); });
const OWN = ["late", "open", "handed", "marked", "second"];

describe("a student's homework", () => {
  const list = async () => (await read(await ASSIGNMENTS(new NextRequest("http://localhost/api/student/assignments")))).body;

  it("comes with the assignments, for their own classes in their own school only", async () => {
    const body = await list();
    expect(body.homework.map((r: any) => r.id).sort()).toEqual([...OWN].sort());
    expect(body.assignments.map((r: any) => r.id)).toEqual(["a-1"]);
    expect(body.homework[0]).toMatchObject({ kind: "HOMEWORK", subject: "MATH", className: "4A Maths" });
  });

  it("is late only when it was not handed in, and shows only a teacher's mark, zero included", async () => {
    const by = Object.fromEntries((await list()).homework.map((r: any) => [r.id, r]));
    expect([by.late.isOverdue, by.open.isOverdue, by.handed.isOverdue]).toEqual([true, false, false]);
    expect(by.late.submission).toBeNull();
    expect(by.handed.submission).toMatchObject({ score: null });
    expect(by.marked.submission).toMatchObject({ score: 0 });
    expect(JSON.stringify(by)).not.toMatch(/97|aiScore/);
  });

  it("opens only in a class the student is in", async () => {
    const open = (id: string) => ONE(new Request("http://localhost"), { params: { id } });
    expect((await open("open")).status).toBe(200);
    expect((await open("otherClass")).status).toBe(404);
    expect((await open("otherSchool")).status).toBe(404);
  });

  it("the homework page lists their own, never another class's or school's", async () => {
    const html = renderToStaticMarkup(await StudentHomeworkList());
    for (const id of OWN) expect(html).toContain(`/student/homework/${id}"`);
    expect(html).not.toMatch(/otherClass|otherSchool/);
    expect(html).toContain("Overdue");
    expect(html).toContain("Teacher&#x27;s mark: 0");
  });

  it("Today lists open homework, links to it, and leaves out what was handed in", async () => {
    const work = await list();
    const answers: Record<string, unknown> = {
      "/api/student/today": { availability: "current", items: [] }, "/api/student/learning-authority/next-action": { available: false },
      "/api/student/assignments": work, "/api/student/teacher-lessons": { lessons: [] },
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => answers[url] })));
    root = createRoot(box);
    await act(async () => { root!.render(<StudentShellV2 identity={{ name: "Musu", grade: 4, userId: "u-1", schoolId: "s-1" }}><TodayV2 /></StudentShellV2>); });
    // Home shows two pieces of work; the rest open in place.
    await act(async () => { [...box.querySelectorAll<HTMLButtonElement>("[aria-labelledby=hand-in-heading] button")].find((b) => b.textContent!.startsWith("Show all"))!.click(); });
    const links = [...box.querySelectorAll("[aria-labelledby=hand-in-heading] a")].map((a) => a.getAttribute("href"));
    expect(links).toContain("/student/homework/open");
    expect(links).toContain("/student/assignments/a-1");
    expect(links).not.toContain("/student/homework/handed");
    expect(links[0]).toBe("/student/homework/late");
    // What a screen reader says is what the page shows: the title, and that it is late.
    const due = box.querySelector("a.home-due")!;
    expect(due.getAttribute("href")).toBe("/student/homework/late");
    expect(due.textContent).toMatch(/^Open due work: late.*Overdue · 5 Jan/);
    const rows = [...box.querySelectorAll("[aria-labelledby=hand-in-heading] a")];
    expect(rows.find((a) => a.getAttribute("href") === "/student/homework/late")!.textContent).toMatch(/^Open homework: late.*Overdue/);
    for (const link of [due, ...rows]) expect(link.hasAttribute("aria-label")).toBe(false);
  });
});

describe("the gradebook", () => {
  beforeEach(() => { h.user = { id: "t-1", role: "TEACHER", schoolId: "s-1" }; });
  const url = "http://localhost/api/teacher/gradebook?classId=mine";

  it("gives homework its own columns and never mixes it with assignments", async () => {
    const { body } = await read(await GRADEBOOK(new NextRequest(url)));
    expect(body.homework.map((c: any) => c.id).sort()).toEqual([...OWN].sort());
    expect(body.homeworkMarks).toContainEqual({ homeworkId: "marked", studentId: "st-1", mark: 0 });
    expect(body.homeworkMarks).toContainEqual({ homeworkId: "handed", studentId: "st-1", mark: null });
    expect(body.assignments.map((a: any) => a.id)).toEqual(["a-1"]);
    expect(body.submissions).toHaveLength(1);
    expect(JSON.stringify(body)).not.toContain("97");
  });

  it("exports homework after the assignment average, which it does not change", async () => {
    const lines = (await (await EXPORT(new NextRequest(url))).text()).split("\n");
    const cells = (line: string) => line.split(",");
    const at = (name: string) => cells(lines[0]).indexOf(name);
    expect(at("Assignment average (%)")).toBe(2);
    expect(cells(lines[1])[at("Assignment average (%)")]).toBe("40");
    expect(cells(lines[1])[at('"Homework: marked"')]).toBe("0");
    expect(cells(lines[1])[at("Homework average (%)")]).toBe("25");
    expect(cells(lines[2])[at("Assignment average (%)")]).toBe("");
    expect(cells(lines[2])[at("Homework average (%)")]).toBe("80");
  });

  it("shows both averages apart on the screen, and says what still needs marking", async () => {
    const { body } = await read(await GRADEBOOK(new NextRequest(url)));
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => body })));
    root = createRoot(box);
    await act(async () => { root!.render(<GradebookPage />); });
    const select = box.querySelector("select")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "mine"); select.dispatchEvent(new Event("change", { bubbles: true })); });
    const heads = [...box.querySelectorAll("thead th")].map((th) => th.textContent);
    const musu = [...box.querySelectorAll("tbody tr")][0].querySelectorAll("th,td");
    expect(musu[heads.indexOf("Assignment average")].textContent).toBe("40%");
    expect(musu[heads.indexOf("Homework average")].textContent).toBe("25%");
    expect(musu[heads.findIndex((t) => t?.startsWith("handed"))].textContent).toBe("To mark");
  });
});
