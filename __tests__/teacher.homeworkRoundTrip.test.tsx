// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, any>;
const world = vi.hoisted(() => ({ user: {} as Row, homework: [] as Row[], sent: [] as Row[], push: vi.fn(), breakLoad: null as null | ((body: Row) => unknown), coTeaches: [] as Row[], audits: [] as Row[], grades: [] as Row[] }));
vi.mock("@/lib/auth", () => ({
  authOptions: {}, requireUser: vi.fn(async () => world.user),
  requireRole: vi.fn(async (...roles: string[]) => { if (!roles.includes(world.user.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return world.user; }),
}));
vi.mock("@/lib/tenant", () => ({ requireTenant: vi.fn(async () => ({ schoolId: world.user.schoolId })) }));
vi.mock("@/lib/audit", async (real) => ({ ...(await real<typeof import("@/lib/audit")>()), logAuditRequired: vi.fn(async (entry: Row) => { world.audits.push({ id: `audit-${world.audits.length + 1}`, createdAt: new Date(), ...entry }); }) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => ({ user: world.user })) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: world.push, refresh: vi.fn(), back: vi.fn() }), redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
const CLASSES = [{ id: "class-1", name: "Grade 4 A", schoolId: "school-1", teacherId: "teacher-1" }, { id: "class-2", name: "Other teacher", schoolId: "school-1", teacherId: "teacher-2" }, { id: "class-9", name: "Other school", schoolId: "school-9", teacherId: "teacher-9" }];
const PUPIL = { id: "student-1", userId: "pupil", user: { name: "Musu", email: null } };
vi.mock("@/lib/db", async () => {
  const { lockedAuthorityReads } = await import("./helpers/lockedAuthorityTx");
  const fits = (row: Row, where: Row = {}) => ["id", "schoolId", "teacherId"].every((key) => where[key] === undefined || row[key] === where[key]);
  const whole = (hw?: Row) => hw ? { ...hw, submissions: world.sent.filter((s) => s.homeworkId === hw.id).map((s) => ({ ...s, Student: PUPIL })), Class: { ...CLASSES.find((c) => c.id === hw.classId), School: { name: "School" }, enrollments: hw.classId === "class-1" ? [{ Student: PUPIL }] : [] } } : null;
  const classOf = async ({ where }: Row) => CLASSES.find((c) => fits(c, where)) ?? null, coTeaches = async ({ where }: Row) => world.coTeaches.filter((a) => a.teacherId === where.teacherId && a.classId === where.classId);
  const prisma: Row = {
    ...lockedAuthorityReads({ user: () => world.user, cls: classOf, assignments: coTeaches }), $executeRaw: async () => 0, $transaction: async (work: (tx: Row) => unknown) => work(prisma),
    auditLog: { findMany: async ({ where }: Row) => world.audits.filter((a) => a.action === where.action) },
    grade: { findFirst: async () => world.grades[0] ?? null, create: async ({ data }: Row) => { const row = { id: "grade-1", ...data }; world.grades.push(row); return row; }, update: async ({ data }: Row) => Object.assign(world.grades[0], data) },
    class: { findUnique: async ({ where }: Row) => CLASSES.find((c) => fits(c, where)) ?? null, findFirst: async ({ where }: Row) => CLASSES.find((c) => fits(c, where)) ?? null },
    student: { findFirst: async () => PUPIL },
    homework: { create: async ({ data }: Row) => { const row = { id: `hw-${world.homework.length + 1}`, createdAt: new Date(), ...data }; world.homework.push(row); return row; }, findFirst: async ({ where }: Row) => whole(world.homework.find((h) => h.id === where.id)) },
    homeworkSubmission: {
      findUnique: async ({ where }: Row) => { const s = world.sent.find((x) => x.id === where.id); return s ? { ...s, Homework: { classId: world.homework.find((h) => h.id === s.homeworkId)!.classId } } : null; },
      findMany: async ({ where }: Row) => world.sent.filter((s) => !where.teacherScore || s.teacherScore !== null).map((s) => ({ ...s, Homework: world.homework.find((h) => h.id === s.homeworkId), Student: PUPIL })),
      updateMany: async ({ where, data }: Row) => { const same = (x: Row, key: string) => where[key] === undefined || (where[key]?.equals ? JSON.stringify(x[key]) === JSON.stringify(where[key].equals) : where[key] instanceof Date ? x[key].getTime() === where[key].getTime() : (x[key] ?? null) === where[key]);
        const s = world.sent.find((x) => Object.keys(where).every((key) => same(x, key))); if (s) Object.assign(s, data); return { count: s ? 1 : 0 }; },
      createMany: async ({ data: [first] }: Row) => { if (!world.sent.some((s) => s.homeworkId === first.homeworkId)) world.sent.push({ id: "sub-1", teacherScore: null, teacherNotes: null, aiScore: null, aiFeedback: null, aiReviewed: false, ...first }); },
      findUniqueOrThrow: async ({ where: { homeworkId_studentId: key } }: Row) => ({ ...world.sent.find((s) => s.homeworkId === key.homeworkId)! }) },
  };
  return { prisma };
});

import { homeworkWork } from "@/lib/gam/seenWork";
import NewHomeworkForm from "@/app/teacher/homework/new/NewHomeworkForm";
import StudentHomeworkTake from "@/app/student/homework/[id]/page";
import TeacherHomeworkDetail from "@/app/teacher/homework/[id]/page";
import AssignmentsHomeworkPage from "@/app/assignments/[id]/page";
import { POST as create } from "@/app/api/homework/create/route";
import * as list from "@/app/api/homework/route";
import { GET as open } from "@/app/api/homework/[id]/route";
import { POST as submit } from "@/app/api/homework/submit/route";
import { POST as grade } from "@/app/api/homework/grade/route";
import { GET as review } from "@/app/api/teacher/classes/[classId]/homework-review/route";
import { TeacherReviewLoader } from "@/components/teacher/TeacherReviewLoader";
import { GradeSubmissionForm } from "@/components/GradeSubmissionForm";

const TEACHER = { id: "teacher-1", role: "TEACHER", schoolId: "school-1" }, STUDENT = { id: "pupil", role: "STUDENT", schoolId: "school-1" };
/** The screens talk to the real routes. Only sign-in and the database are pretend. */
const screenFetch = vi.fn(async (input: string, init?: RequestInit) => {
  const request = new Request(`http://localhost${input}`, init as RequestInit);
  if (input === "/api/homework/create") return create(request);
  if (input === "/api/homework") return (list as Row)[request.method]?.(request) ?? new Response(null, { status: 405 });
  if (input === "/api/homework/submit") return submit(request);
  if (input === "/api/homework/grade") return grade(request);
  if (input.endsWith("/homework-review")) return review(request, { params: { classId: input.split("/")[4] } });
  if (input.includes("/preview-evidence")) return new Response(null, { status: 404 });
  const response = await open(request, { params: { id: input.split("/").pop()! } });
  return world.breakLoad ? Response.json(world.breakLoad(await response.json())) : response;
});
let root: Root | null = null, box: HTMLElement;
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((done) => setTimeout(done, 0)); });
async function show(screen: ReactElement) { if (root) await act(async () => { root!.unmount(); }); root = createRoot(box); await act(async () => { root!.render(screen); }); await settle(); }
const type = (field: Element, value: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })); });
const sendButton = () => [...box.querySelectorAll("button")].find((b) => /^hand in$|send again/i.test(b.textContent ?? ""));
const answers = () => [...box.querySelectorAll("textarea")];
async function fillForm(questions: string, dueAt = "2027-01-15") {
  world.user = TEACHER; await show(<NewHomeworkForm classes={[{ id: "class-1", name: "Grade 4 A" }]} />);
  for (const [name, value] of Object.entries({ title: "Fractions", instructions: "Show your steps.", questions, dueAt })) await type(box.querySelector(`[name="${name}"]`)!, value);
  await act(async () => { box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
}
const openAsStudent = (id = "hw-1") => { world.user = STUDENT; return show(<StudentHomeworkTake params={{ id }} />); };
const page = async (Page: (props: { params: { id: string } }) => Promise<ReactElement>, user: Row) => { world.user = user; const view = document.createElement("div"); view.innerHTML = renderToStaticMarkup(await Page({ params: { id: "hw-1" } })); return view.textContent ?? ""; };
const save = (body: Row, user: Row = TEACHER) => { world.user = user; return create(new Request("http://localhost/api/homework/create", { method: "POST", body: JSON.stringify({ classId: "class-1", title: "T", questions: [{ prompt: "Q" }], ...body }) })); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); vi.stubGlobal("fetch", screenFetch); vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(world, { homework: [], sent: [], breakLoad: null, coTeaches: [], audits: [], grades: [] }); world.push.mockReset(); box = document.body.appendChild(document.createElement("div")); localStorage.clear();
});
afterEach(async () => { if (root) await act(async () => { root!.unmount(); }); root = null; box.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("one homework, from the teacher to the student and back", () => {
  it("keeps every question, and every answer beside its own question", async () => {
    await fillForm("What is 3/4 + 1/2?\n\nWhat is a fraction?\nDraw one half.");
    expect(world.push).toHaveBeenCalledWith("/teacher/homework"); expect(world.homework).toHaveLength(1);
    expect(world.homework[0]).toMatchObject({ classId: "class-1", title: "Fractions", instructions: "Show your steps.", createdById: "teacher-1", questions: [{ id: "q1", prompt: "What is 3/4 + 1/2?", type: "FR", points: 5 }, { id: "q2", prompt: "What is a fraction?" }, { id: "q3", prompt: "Draw one half." }] });
    expect(world.homework[0].dueAt.toISOString()).toBe("2027-01-15T23:59:59.000Z");

    await openAsStudent(); expect(box.textContent).toContain("Show your steps."); expect(box.textContent).toContain("What is a fraction?"); expect(answers()).toHaveLength(3);
    await type(answers()[0], "5/4"); await type(answers()[2], "a half circle"); await act(async () => { sendButton()!.click(); }); await settle();
    expect(world.sent[0].answers).toEqual(["5/4", "", "a half circle"]);

    const teacher = await page(TeacherHomeworkDetail, TEACHER), [first, second, third] = ["What is 3/4 + 1/2?", "What is a fraction?", "Draw one half."].map((q) => teacher.lastIndexOf(q));
    expect(teacher.slice(first, second)).toContain("5/4"); expect(teacher.slice(second, third)).toContain("No answer"); expect(teacher.slice(third)).toContain("a half circle");
  });
  it("reads all four question shapes on all three pages, and keeps the place of one it cannot read", async () => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Old", instructions: null, dueAt: null, questions: ["As plain text", { prompt: "As prompt" }, { type: "FR" }, { question: "As question" }, { text: "As text" }] });
    const wanted = ["As plain text", "As prompt", "Question 3", "As question", "As text"];
    await openAsStudent(); for (const text of wanted) expect(box.textContent).toContain(text);
    expect(answers()).toHaveLength(5); await type(answers()[3], "fourth"); await act(async () => { sendButton()!.click(); }); await settle(); expect(world.sent[0].answers).toEqual(["", "", "", "fourth", ""]);
    for (const text of [await page(TeacherHomeworkDetail, TEACHER), await page(AssignmentsHomeworkPage, STUDENT)]) for (const one of wanted) expect(text).toContain(one);
  });
  it("shows the answers already sent when the student comes back, and does not blank them", async () => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Old", questions: [{ prompt: "A" }, { prompt: "B" }] }); world.sent.push({ id: "sub-1", homeworkId: "hw-1", studentId: "student-1", answers: ["first", { answer: "second" }], submittedAt: new Date(), aiReviewed: false });
    await openAsStudent(); expect(answers().map((a) => a.value)).toEqual(["first", "second"]);
    await type(answers()[1], "better"); await act(async () => { sendButton()!.click(); }); await settle(); expect(world.sent[0].answers).toEqual(["first", "better"]);
  });
  it.each([["left out", ({ homework }: Row) => ({ homework })], ["unreadable", ({ homework }: Row) => ({ homework, submission: { answers: { a: 1 } } })]])("does not let the student send over earlier answers that are %s", async (_why, breakLoad) => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Old", questions: [{ prompt: "A" }] }); world.breakLoad = breakLoad;
    await openAsStudent(); expect(box.querySelector('[role="alert"]')?.textContent).toContain("earlier answers"); expect(sendButton()?.disabled ?? true).toBe(true);
  });
  it("shows the pupil the teacher's mark and words, and says so before there is one", async () => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Old", questions: [{ prompt: "A" }] }); const row: Row = { id: "sub-1", homeworkId: "hw-1", studentId: "student-1", answers: ["first"], teacherScore: null, teacherNotes: "not ready", aiScore: 91, aiFeedback: { summary: "machine words" }, aiReviewed: false }; world.sent.push(row);
    await openAsStudent(); expect(box.textContent).toContain("Your teacher has not marked this yet"); for (const hidden of ["91", "machine words", "not ready"]) expect(box.textContent).not.toContain(hidden);
    Object.assign(row, { teacherScore: 80, teacherNotes: "Good start. Check part two." }); await openAsStudent();
    expect(box.textContent).toContain("80%"); expect(box.textContent).toContain("Good start. Check part two."); expect(box.textContent).not.toContain("has not marked this yet"); expect(box.textContent).not.toContain("91");
    Object.assign(row, { teacherScore: 0, teacherNotes: null }); await openAsStudent(); expect(box.textContent).toContain("0%");
    expect(box.textContent).toContain("They cannot be changed now"); expect(sendButton()).toBeUndefined(); expect(answers()[0].disabled).toBe(true);
  });
  it("keeps a half-written answer for that pupil only, and forgets it once the server has it", async () => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Old", questions: [{ prompt: "A" }, { prompt: "B" }] });
    await openAsStudent(); await type(answers()[1], "half writ"); await openAsStudent(); expect(answers().map((a) => a.value)).toEqual(["", "half writ"]);
    expect(box.textContent).toContain("not sent yet");
    PUPIL.id = "student-2"; try { await openAsStudent(); expect(answers().map((a) => a.value)).toEqual(["", ""]); } finally { PUPIL.id = "student-1"; }
    await openAsStudent(); await act(async () => { sendButton()!.click(); }); await settle(); expect(world.sent[0].answers).toEqual(["", "half writ"]);
    expect(Object.keys(localStorage).filter((key) => key.includes("homework-draft"))).toEqual([]);
  });
  it("keeps the draft when the server refuses it, and drops one that is older than the answers sent", async () => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Old", questions: [{ prompt: "A" }] });
    await openAsStudent(); await type(answers()[0], "mine");
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => init?.method === "POST" ? new Response("{}", { status: 400 }) : screenFetch(input, init));
    await act(async () => { sendButton()!.click(); }); await settle(); vi.stubGlobal("fetch", screenFetch);
    await openAsStudent(); expect(answers()[0].value).toBe("mine");
    world.sent.push({ id: "sub-1", homeworkId: "hw-1", studentId: "student-1", answers: ["sent from another phone"], teacherScore: null, teacherNotes: null, aiScore: null, aiFeedback: null, aiReviewed: false });
    await openAsStudent(); expect(answers()[0].value).toBe("sent from another phone");
  });
  it("a mark given while the page was open closes the homework, and the pupil is told, not promised a later sending", async () => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Old", questions: [{ prompt: "A" }] }); const row: Row = { id: "sub-1", homeworkId: "hw-1", studentId: "student-1", answers: ["first"], submittedAt: new Date(), teacherScore: null, teacherNotes: null, aiScore: null, aiFeedback: null, aiReviewed: false }; world.sent.push(row);
    await openAsStudent(); await type(answers()[0], "second"); row.teacherScore = 70; await act(async () => { sendButton()!.click(); }); await settle();
    expect(row).toMatchObject({ answers: ["first"], teacherScore: 70 }); expect(box.textContent).toContain("already marked this homework"); expect(box.textContent).not.toContain("Saved on this device");
  });
  it("tells the teacher why nothing was saved, and keeps the form", async () => {
    await fillForm(" \n "); expect(world.homework).toHaveLength(0); expect(world.push).not.toHaveBeenCalled(); expect(box.querySelector('[role="alert"]')?.textContent).toBe("Add at least one question."); expect(box.querySelector<HTMLInputElement>('[name="title"]')!.value).toBe("Fractions");
  });
});

describe("the same homework in GAM", () => {
  const marked = async (aiScore: number | null) => {
    world.homework.push({ id: "hw-1", classId: "class-1", title: "Fractions", questions: [{ prompt: "A" }], dueAt: null });
    world.sent.push({ id: "sub-1", homeworkId: "hw-1", studentId: "student-1", answers: ["5/4"], submittedAt: new Date(), aiScore, aiFeedback: aiScore === null ? null : { feedback: "Good steps." }, aiReviewed: false, teacherScore: null, teacherNotes: null });
  };
  const openReview = () => { world.user = TEACHER; return show(<TeacherReviewLoader classId="class-1" />); };
  const press = (label: string) => act(async () => { [...box.querySelectorAll("button")].find((b) => b.textContent!.trim() === label)!.click(); });
  const official = () => world.audits.filter((a) => a.action === "homework.grade.official");

  it("goes from the teacher to the student, to a provisional AI score, to the teacher's official mark, and back to the student", async () => {
    await fillForm("What is 3/4 + 1/2?"); await openAsStudent(); await type(answers()[0], "5/4"); await act(async () => { sendButton()!.click(); }); await settle();
    Object.assign(world.sent[0], { aiScore: 71.6, aiFeedback: { feedback: "Good steps." } });

    const waiting = await page(AssignmentsHomeworkPage, STUDENT); expect(waiting).toContain("Awaiting teacher review"); expect(waiting).not.toContain("72%");
    await openReview(); expect(box.textContent).toContain("PROVISIONAL: AI suggestion, not an official mark"); expect(box.textContent).toContain("Awaiting teacher mark");
    expect(world.sent[0].teacherScore).toBeNull(); expect(world.grades).toHaveLength(0); expect(official()).toHaveLength(0);

    await press("Approve AI suggestion"); await settle();
    expect(world.sent[0].teacherScore).toBe(72); expect(world.grades).toMatchObject([{ classId: "class-1", studentId: "student-1", percent: 72 }]);
    expect(official()).toMatchObject([{ userId: "teacher-1", schoolId: "school-1", resourceId: "grade-1", details: { submissionId: "sub-1", basis: "CLASS_TEACHER", teacherScore: 72, previousTeacherScore: null, revisionSeq: 1 } }]);
    expect(box.textContent).toContain("Official: 72%");
    const back = await page(AssignmentsHomeworkPage, STUDENT); expect(back).toContain("72%"); expect(back).not.toMatch(/provisional|awaiting/i);
  });
  it("records the teacher's own mark instead of the AI score", async () => {
    await marked(40); await openReview(); await press("Override"); await type(box.querySelector('input[type="number"]')!, "0"); await act(async () => { box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
    expect(world.sent[0]).toMatchObject({ teacherScore: 0, aiScore: 40 }); expect(official()).toHaveLength(1); expect(await page(AssignmentsHomeworkPage, STUDENT)).toContain("0%");
  });
  it("tells the teacher in plain words that the mark changed, and leaves the form usable", async () => {
    await marked(null); world.sent[0].teacherScore = 90; world.user = TEACHER;
    await show(<GradeSubmissionForm submissionId="sub-1" initialScore={50} initialNotes={null} initialRevision={null} seenWork={homeworkWork(world.sent[0] as never)} />);
    await act(async () => { box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
    expect(box.querySelector('[role="alert"]')?.textContent).toBe("This mark changed after you opened the page. Reload the page to see the current mark.");
    expect(world.sent[0].teacherScore).toBe(90); expect(official()).toHaveLength(0); expect(box.querySelector("button")!.disabled).toBe(false);
  });
  it("lets the teacher correct a mark that was just saved", async () => {
    await marked(null); world.user = TEACHER; await show(<GradeSubmissionForm submissionId="sub-1" initialScore={null} initialNotes={null} initialRevision={null} seenWork={homeworkWork(world.sent[0] as never)} />);
    await type(box.querySelector('input[type="number"]')!, "60"); await act(async () => { box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
    expect(world.sent[0].teacherScore).toBe(60); expect(box.querySelector("button")!.disabled).toBe(false);
  });
  it.each([["a demo school", "school-cha", "This is a demo school. Homework cannot be marked here yet."]])("explains a refusal in %s", async (_name, demoSchool, message) => {
    await marked(null); world.user = { ...TEACHER, schoolId: demoSchool }; await show(<GradeSubmissionForm submissionId="sub-1" initialScore={50} initialNotes={null} initialRevision={null} seenWork={homeworkWork(world.sent[0] as never)} />);
    await act(async () => { box.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
    expect(box.querySelector('[role="alert"]')?.textContent).toBe(message); expect(world.sent[0].teacherScore).toBeNull();
  });
  it("links the class teacher from the homework to the class review", async () => { await marked(null); expect(await page(TeacherHomeworkDetail, TEACHER)).toContain("Review this class's work"); });
});

describe("saving homework", () => {
  it("refuses a co-teacher, because homework names no subject", async () => {
    world.coTeaches = [{ teacherId: "teacher-1", classId: "class-2", subject: "MATHEMATICS" }]; expect((await save({ classId: "class-2" })).status).toBe(403); expect(world.homework).toHaveLength(0);
  });
  it.each([["no question", { questions: [] }], ["questions left out", { questions: undefined }], ["an empty question", { questions: [{ prompt: "  " }] }], ["too many questions", { questions: Array(51).fill({ prompt: "Q" }) }], ["a day that does not exist", { dueAt: "2027-02-30" }], ["a word as date", { dueAt: "soon" }], ["no title", { title: " " }], ["a very long title", { title: "x".repeat(201) }]])("refuses %s and saves nothing", async (_name, body) => {
    const response = await save(body); expect(response.status).toBe(422); expect((await response.json()).error).toMatch(/^[A-Z].*\.$/); expect(world.homework).toHaveLength(0);
  });
  it.each([["none", null, null], ["a day", "2027-01-15", "2027-01-15T23:59:59.000Z"], ["an exact time", "2027-01-15T10:00:00.000Z", "2027-01-15T10:00:00.000Z"]])("accepts %s as due date", async (_name, dueAt, stored) => {
    expect((await save({ dueAt })).status).toBe(200); expect(world.homework[0].dueAt?.toISOString() ?? null).toBe(stored);
  });
  const admin = { id: "admin-1", role: "ADMIN", schoolId: "school-1" };
  it.each([["a teacher, another teacher's class", TEACHER, "class-2", 403], ["a teacher, another school's class", TEACHER, "class-9", 404], ["an admin, another school's class", admin, "class-9", 404], ["an admin, a missing class", admin, "class-0", 404], ["an admin without a school", { ...admin, schoolId: null }, "class-1", 403], ["a student", STUDENT, "class-1", 403]])("refuses %s", async (_name, user, classId, status) => {
    expect((await save({ classId }, user)).status).toBe(status); expect(world.homework).toHaveLength(0);
  });
  it("gives the same answer for a missing class and another school's class", async () => {
    expect(await (await save({ classId: "class-9" }, admin)).json()).toEqual(await (await save({ classId: "class-0" }, admin)).json());
  });
  it("lets an admin create for a class in their own school", async () => { expect((await save({ classId: "class-2" }, admin)).status).toBe(200); });
});
