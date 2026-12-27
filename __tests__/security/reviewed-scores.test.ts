import { beforeEach, describe, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ id: "u-1", role: "STUDENT", schoolId: "s-1" }));
const db = vi.hoisted(() => ({
  student: { findFirst: vi.fn() },
  homework: { findFirst: vi.fn(), findMany: vi.fn() },
  enrollment: { findFirst: vi.fn() },
  homeworkSubmission: { findUnique: vi.fn() },
  record: vi.fn(),
  class: { findFirst: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/homework/recordSubmission", async (real) => ({ ...(await real<typeof import("@/lib/homework/recordSubmission")>()), recordHomeworkSubmission: db.record }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => user, requireRole: async () => user }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: user.schoolId }) }));

import { GET as list } from "@/app/api/homework/route";
import { POST as save } from "@/app/api/homework/[id]/route";
import { POST as submit } from "@/app/api/homework/submit/route";

const row = {
  id: "sub-1", homeworkId: "hw-1", studentId: "st-1", answers: ["my answer"], clientSubmissionId: "c-1",
  submittedAt: new Date("2026-12-20T10:00:00Z"), teacherScore: null, teacherNotes: null,
  aiReviewed: false, aiScore: 41, aiFeedback: { overallFeedback: "AI ONLY" },
};
const post = (body: object) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(user, { id: "u-1", role: "STUDENT" });
  db.student.findFirst.mockResolvedValue({ id: "st-1" });
  db.homework.findFirst.mockResolvedValue({ id: "hw-1", classId: "c-1", Class: { enrollments: [{ id: "e-1" }] } });
  db.enrollment.findFirst.mockResolvedValue({ id: "e-1" });
});

describe("a pupil who hands in homework", () => {
  const ways: [string, () => Promise<Response>][] = [
    ["saving on the homework page", () => save(post({ answers: ["my answer"] }), { params: { id: "hw-1" } })],
    ["handing in", () => submit(post({ homeworkId: "hw-1", answers: ["my answer"] }))],
    ["sending the same work again", () => submit(post({ homeworkId: "hw-1", answers: ["my answer"], clientSubmissionId: "c-1" }))],
  ];
  it.each(ways)("gets no AI score or comment before a teacher has reviewed it: %s", async (_way, send) => {
    db.record.mockResolvedValue({ ok: true, submission: row });
    db.homeworkSubmission.findUnique.mockResolvedValue(row);
    const res = await send();
    expect(res.status).toBe(200);
    const { submission } = await res.json();
    expect(submission).toMatchObject({ id: "sub-1", answers: ["my answer"], aiScore: null, aiFeedback: null });
    expect(JSON.stringify(submission)).not.toMatch(/41|AI ONLY/);
  });
  it.each(ways)("still gets them once a teacher has: %s", async (_way, send) => {
    db.record.mockResolvedValue({ ok: true, submission: { ...row, aiReviewed: true } });
    db.homeworkSubmission.findUnique.mockResolvedValue({ ...row, aiReviewed: true });
    expect((await (await send()).json()).submission).toMatchObject({ aiScore: 41, aiFeedback: { overallFeedback: "AI ONLY" } });
  });
});

describe("homework a teacher has marked", () => {
  it.each([["the homework page", () => save(post({ answers: ["new"] }), { params: { id: "hw-1" } })], ["handing in", () => submit(post({ homeworkId: "hw-1", answers: ["new"] }))]])("is refused with a reason: %s", async (_way, send) => {
    db.record.mockResolvedValue({ ok: false, refusal: "marked", current: row });
    const res = await send(), body = await res.json();
    expect([res.status, body.code]).toEqual([409, "HOMEWORK_MARKED"]);
    expect(JSON.stringify(body)).not.toMatch(/41|AI ONLY/);
  });
});

describe("the homework of a class", () => {
  const ask = () => list(new Request("http://localhost/api/homework?classId=class-0000001"));
  beforeEach(() => {
    db.homework.findMany.mockResolvedValue([{ id: "hw-1", title: "Halves" }]);
    // Answers as the database would: the row only when every asked condition holds.
    db.class.findFirst.mockImplementation(async ({ where }: any) =>
      where.id === "class-0000001" && where.schoolId === "s-1" && (where.teacherId === undefined || where.teacherId === "ann") ? { id: where.id } : null);
  });
  it.each([["ann", "TEACHER", 200], ["bob", "TEACHER", 404], ["adm", "ADMIN", 200]])("%s, %s: %i", async (id, role, status) => {
    Object.assign(user, { id, role });
    expect((await ask()).status).toBe(status);
    expect(db.homework.findMany).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });
});
