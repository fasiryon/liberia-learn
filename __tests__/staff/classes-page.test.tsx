// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ actor: {} as any, performance: vi.fn(), enrollments: vi.fn(), finished: vi.fn(), quizzes: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => { if (!roles.includes(m.actor.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return m.actor; } }));
vi.mock("@/lib/reporting/teacherClassPerformance", () => ({ buildTeacherClassPerformance: m.performance }));
vi.mock("@/lib/db", () => ({ prisma: { enrollment: { findMany: m.enrollments }, studentProgress: { findMany: m.finished }, assessmentAttempt: { findMany: m.quizzes } } }));
import { GET } from "@/app/api/teacher/students/route";
import ClassesPage from "@/app/teacher/students/page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const pupil = (id: string, name: string | null, classId = "c-1") => ({ classId, Student: { id, user: { id: `user-${id}`, name } } });
beforeEach(() => {
  vi.clearAllMocks(); m.actor = { id: "t-1", role: "TEACHER", schoolId: "s-1" };
  m.performance.mockResolvedValue([
    { classId: "c-1", className: "Grade 7", subject: "MATH", findingItHard: [{ studentId: "hard" }], notStartedOrAway: [{ studentId: "new", daysSinceActivity: null }, { studentId: "hard", daysSinceActivity: 9 }] },
    { classId: "c-2", className: "Grade 8", subject: "SCIENCE", findingItHard: [], notStartedOrAway: [] },
  ]);
  m.enrollments.mockResolvedValue([pupil("new", "Ade"), pupil("steady", "Bea"), pupil("hard", "Zoe"), pupil("steady", "Bea", "c-2"), pupil("blank", null)]);
  m.finished.mockResolvedValue([["c-1", "w-1"], ["c-1", "w-1"], ["c-1", "w-2"], ["c-2", "w-3"]].map(([classId, scheduledWorkId]) => ({ studentId: "user-steady", scheduledWorkId, scheduledWork: { classId } })));
  // Newest first.
  m.quizzes.mockResolvedValue([{ classId: "c-1", studentId: "steady", score: 0.8 }, { classId: "c-1", studentId: "steady", score: 0.7 }, { classId: "c-1", studentId: "hard", score: 0.4 }]);
});

describe("the pupils of a class", () => {
  it("those finding it hard come first, then those away, and no result is null, never 0", async () => {
    const { classes } = await (await GET()).json();
    expect(classes[0].pupils.map((row: any) => [row.name, row.lessonsFinished, row.lastQuiz, row.quizAverage, row.findingItHard, row.away])).toEqual([
      ["Zoe", 0, 40, 40, true, { days: 9 }], ["Ade", 0, null, null, false, { days: null }], ["Bea", 2, 80, 75, false, null], ["Name not set", 0, null, null, false, null],
    ]);
  });
  it("a pupil in two classes has the results of each class apart", async () => {
    const { classes } = await (await GET()).json();
    expect(classes[1].pupils).toEqual([expect.objectContaining({ name: "Bea", lessonsFinished: 1, lastQuiz: null })]);
  });
  it("asks only for this teacher's classes, and for no email address", async () => {
    await GET();
    expect(m.performance).toHaveBeenCalledWith("t-1", "s-1");
    for (const ask of [m.enrollments, m.quizzes]) expect(ask.mock.calls[0][0].where.classId).toEqual({ in: ["c-1", "c-2"] });
    expect(JSON.stringify(m.enrollments.mock.calls)).not.toContain("email");
  });
  it("is closed to pupils and parents", async () => {
    for (const role of ["STUDENT", "GUARDIAN"]) { m.actor = { id: "x", role, schoolId: "s-1" }; expect((await GET()).status).toBe(403); }
    expect(m.performance).not.toHaveBeenCalled();
  });
});

describe("the Classes page", () => {
  let root: Root, box: HTMLElement;
  const start = async (answer: () => Promise<Response>) => { vi.stubGlobal("fetch", vi.fn(answer)); await act(async () => root.render(<ClassesPage />)); };
  beforeEach(() => { window.history.replaceState(null, "", "/teacher/students"); box = document.body.appendChild(document.createElement("div")); root = createRoot(box); });
  afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

  it("shows one class at a time, with its own attendance link and true words", async () => {
    await start(GET);
    expect(box.querySelector("h1")!.textContent).toBe("Grade 7");
    expect(box.textContent).toContain("Zoe0 lessons finished · 40% on the last quiz, 40% on averageFinding it hardNo work for 9 days");
    expect(box.textContent).toContain("Ade0 lessons finished · No quiz yetNot started");
    expect(box.textContent).not.toMatch(/on track|at risk/i);
    await act(async () => [...box.querySelectorAll("button")].find((row) => row.textContent === "Grade 8")!.click());
    expect(box.querySelector("h1")!.textContent).toBe("Grade 8");
    expect(box.querySelector('a[href="/teacher/attendance?classId=c-2"]')).not.toBeNull();
    expect(window.location.search).toBe("?classId=c-2");
  });
  it("opens the class in the address, and not one that is not theirs", async () => {
    window.history.replaceState(null, "", "/teacher/students?classId=c-2"); await start(GET);
    expect(box.querySelector("h1")!.textContent).toBe("Grade 8");
    await act(async () => root.unmount()); root = createRoot(box); window.history.replaceState(null, "", "/teacher/students?classId=other"); await start(GET);
    expect(box.querySelector("h1")!.textContent).toBe("Grade 7");
  });
  it("does not say there is no class when the list could not load", async () => {
    await start(async () => new Response("{}", { status: 500 }));
    expect(box.textContent).toContain("could not load"); expect(box.textContent).not.toContain("has not given you a class");
  });
  it("says when there is no class yet", async () => { m.performance.mockResolvedValue([]); await start(GET); expect(box.textContent).toContain("Your school has not given you a class yet"); });
});
