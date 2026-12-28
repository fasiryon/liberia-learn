// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/** One list for the two kinds of work a teacher marks. */
const m = vi.hoisted(() => ({ actor: {} as any, assignments: vi.fn(), homework: vi.fn(), lessons: vi.fn(async (): Promise<any[]> => []), runs: vi.fn(async (): Promise<any[]> => []), audits: vi.fn(async (_args: any): Promise<any[]> => []) }));
vi.mock("@/lib/auth", () => ({ requireRole: async (...roles: string[]) => { if (!roles.includes(m.actor.role)) throw Object.assign(new Error("Forbidden"), { status: 403 }); return m.actor; } }));
vi.mock("@/lib/db", () => ({ prisma: { assignmentSubmission: { findMany: m.assignments }, homeworkSubmission: { findMany: m.homework }, auditLog: { findMany: m.audits }, scheduledWork: { findMany: m.lessons }, labSession: { findMany: m.runs } } }));
vi.mock("@/lib/serverFlags", async (original) => ({ ...(await original<object>()), isVirtualLabsEnabled: () => true }));
import { GET } from "@/app/api/teacher/marking/route";

const cls = { id: "c-1", name: "Grade 7", subject: "MATH" };
const pupil = { id: "p-1", userId: "user-1", user: { name: "Pupil One" } };
const handed = (extra: object = {}) => ({
  id: "a-1", turnedInAt: new Date("2027-01-12T09:00:00Z"), content: "10 m", score: null, feedback: null, gradedAt: null, gradedBy: null, aiGrade: null, aiFeedback: null, aiRationale: null,
  teacherApproved: false, autoReleasedAt: null, Student: pupil, Assignment: { id: "w-1", title: "Measure", description: "Find the perimeter.", points: 20, dueAt: new Date("2027-01-11T23:59:59Z"), Class: cls }, ...extra,
});
const homework = (extra: object = {}) => ({
  id: "h-1", submittedAt: new Date("2027-01-10T09:00:00Z"), answers: [{ answer: "12" }], teacherScore: null, teacherNotes: null, aiScore: null, aiFeedback: null, aiReviewed: false,
  Student: pupil, Homework: { id: "hw-1", title: "Halves", instructions: "Show your work.", questions: [{ prompt: "Half of 24?" }], dueAt: null, Class: cls }, ...extra,
});
const ask = async (query = "") => { const res = await GET(new NextRequest(`http://localhost/api/teacher/marking${query}`)); return { status: res.status, body: await res.json() }; };

beforeEach(() => { vi.clearAllMocks(); m.actor = { id: "t-1", role: "TEACHER", schoolId: "s-1" }; m.assignments.mockResolvedValue([]); m.homework.mockResolvedValue([]); });

describe("the work to mark", () => {
  it("is one list, oldest first, with the question beside the answer", async () => {
    m.assignments.mockResolvedValue([handed()]); m.homework.mockResolvedValue([homework()]);
    const { body } = await ask();
    expect(body.work.map((row: any) => [row.key, row.title, row.points, row.late])).toEqual([["homework:h-1", "Halves", 100, false], ["assignment:a-1", "Measure", 20, true]]);
    expect(body.work[0].answers).toEqual([{ question: "Half of 24?", answer: "12" }]);
    expect(body.work[1]).toMatchObject({ instructions: "Find the perimeter.", answers: [{ question: null, answer: "10 m" }], mark: null, comment: "" });
  });

  it("holds only this teacher's own classes, and the whole school for its administrator", async () => {
    await ask();
    expect(m.assignments.mock.calls[0][0].where.Assignment).toEqual({ Class: { schoolId: "s-1", teacherId: "t-1" } });
    expect(m.homework.mock.calls[0][0].where.Homework).toEqual({ Class: { schoolId: "s-1", teacherId: "t-1" } });
    m.actor = { id: "a-1", role: "ADMIN", schoolId: "s-1" };
    await ask();
    expect(m.homework.mock.calls[1][0].where.Homework).toEqual({ Class: { schoolId: "s-1" } });
  });

  it.each([["STUDENT", 403], ["GUARDIAN", 403]])("is closed to %s", async (role, status) => {
    m.actor = { id: "x", role, schoolId: "s-1" };
    expect((await ask()).status).toBe(status);
    expect(m.assignments).not.toHaveBeenCalled();
  });

  it("puts the lab of the homework's own lesson beside the answers, and gives it no part in the mark", async () => {
    m.homework.mockResolvedValue([homework({ Homework: { ...homework().Homework, scheduledWorkId: "lesson-1" } }), homework({ id: "h-2" })]);
    m.lessons.mockResolvedValue([{ id: "lesson-1", classId: "c-1", suggestedLabs: [{ labId: "g4-solid-figures" }] }]);
    m.runs.mockResolvedValue([{ id: "run-1", labId: "g4-solid-figures", studentId: "user-1", scheduledWorkId: "lesson-1", schoolId: "s-1", observations: null }]);
    const { body } = await ask();
    expect(body.work.map((row: any) => [row.id, row.labRuns?.map((run: any) => run.state), row.mark, row.points])).toEqual([["h-1", ["not_started"], null, 100], ["h-2", undefined, null, 100]]);
    expect(JSON.stringify(body)).not.toContain("user-1");
  });

  it("asks for a school", async () => { m.actor.schoolId = null; expect((await ask()).status).toBe(400); });

  it("keeps software marks waiting for the teacher, and leaves out marks a teacher gave", async () => {
    m.assignments.mockResolvedValue([
      handed({ id: "released", score: 85, aiGrade: 85, autoReleasedAt: new Date("2027-01-13T00:00:00Z") }),
      handed({ id: "again", score: 15, gradedBy: "t-1", autoReleasedAt: new Date("2027-01-13T00:00:00Z"), gradedAt: new Date("2027-01-14T00:00:00Z") }),
    ]);
    const { body } = await ask();
    expect(body.work.map((row: any) => [row.id, row.mark, row.saved])).toEqual([["released", null, { score: 85 }]]);
  });

  it("gives a suggestion apart from the mark, and none for a possible placeholder", async () => {
    m.assignments.mockResolvedValue([handed({ aiGrade: 85, aiRationale: "Clear steps", aiFeedback: "Well done" }), handed({ id: "a-2", aiGrade: 50 })]);
    const { body } = await ask();
    expect(body.work.map((row: any) => row.suggestion)).toEqual([{ percent: 85, mark: 17, reason: "Clear steps", comment: "Well done" }, { percent: 50, mark: null, reason: null, comment: null }]);
  });

  it("says when stored answers cannot be read, and does not call them empty", async () => {
    m.homework.mockResolvedValue([homework({ answers: { old: true } }), homework({ id: "h-2", answers: [] })]);
    const { body } = await ask();
    expect(body.work.map((row: any) => [row.unreadable, row.answers[0].answer])).toEqual([[true, ""], [false, ""]]);
  });

  it("sends no email address", async () => {
    m.assignments.mockResolvedValue([handed({ Student: { id: "p-2", user: { name: null } } })]);
    const { body } = await ask();
    expect(body.work[0].pupil).toBe("Name not set");
    expect(JSON.stringify(m.assignments.mock.calls)).not.toContain("email");
  });

  it("says when there is more than it shows", async () => {
    m.assignments.mockResolvedValue(Array.from({ length: 201 }, (_, i) => handed({ id: `a-${i}` })));
    const { body } = await ask();
    expect([body.work.length, body.more]).toEqual([200, true]);
  });
});

it("marked work comes newest first, with the version its next change must name", async () => {
  m.assignments.mockResolvedValue([handed({ score: 17, teacherApproved: true, gradedBy: "t-1", feedback: "Good" })]);
  m.homework.mockResolvedValue([homework({ teacherScore: 82.5, teacherNotes: "Check b" })]);
  m.audits.mockResolvedValue([{ id: "audit-9", createdAt: new Date(), details: { submissionId: "h-1", revisionSeq: 1 } }]);
  const { body } = await ask("?view=marked");
  expect(body.work.map((row: any) => [row.id, row.mark, row.comment, row.saved])).toEqual([["a-1", 17, "Good", { score: 17 }], ["h-1", 82.5, "Check b", { score: 82.5, revision: "audit-9" }]]);
});
