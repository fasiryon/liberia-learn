/**
 * AT-GRADE-01-HW (GAM-001 candidate #1, founder P6 / D3): POST /api/homework/grade writes the official Grade row, so it is
 * decided by lib/authz/classAuthority with the class-teacher-only function class.grade.official: the class's teacher
 * (Class.teacherId) or an ADMIN of the class's school. A subject co-teacher (TeacherAssignment) never holds it (official
 * grades are not D1 assessment review), same-school membership is never a basis, a class with no teacherId is ADMIN-only,
 * and another school's class is refused. Every denial is a 403 before any write.
 * The submission update, the Grade update or create, and logAuditRequired (actor, basis, previous and new percent) run in
 * ONE transaction. The grading formula (rounded mean of the student's graded submissions in the class) is unchanged.
 * Synthetic identities and mocks only.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Actor = { id: string; role: string; schoolId: string | null };
const m = vi.hoisted(() => ({
  actor: null as unknown as Actor,
  classes: {} as Record<string, { schoolId: string; teacherId: string | null }>,
  assignments: [] as { schoolId: string; teacherId: string; classId: string; subject: string }[],
  submission: null as null | { id: string; studentId: string; teacherScore: number | null; Homework: { classId: string } },
  otherScores: [] as number[],
  existingGrade: null as null | { id: string; percent: number },
  tx: {} as Record<string, unknown>,
  txSubmissionUpdate: vi.fn(), txGradeUpdate: vi.fn(), txGradeCreate: vi.fn(),
  outerWrite: vi.fn(), audit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireUser: async () => m.actor,
  requireRole: async (...roles: string[]) => {
    if (!roles.includes(m.actor.role)) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return m.actor;
  },
}));
vi.mock("@/lib/tenant", () => ({
  requireTenant: async () => {
    if (!m.actor.schoolId) throw Object.assign(new Error("Missing schoolId"), { status: 400 });
    return { user: m.actor, schoolId: m.actor.schoolId };
  },
}));
vi.mock("@/lib/audit", () => ({ logAuditRequired: m.audit, logAudit: async () => undefined }));
vi.mock("@/lib/db", async () => {
  const { lockedAuthorityReads } = await import("../helpers/lockedAuthorityTx");
  const tx = {
    ...lockedAuthorityReads({ user: () => m.actor, cls: ({ where }) => m.classes[where.id] ?? null,
      assignments: ({ where }) => m.assignments.filter((r) => Object.entries(where).every(([k, v]) => (r as Record<string, unknown>)[k] === v)) }),
    // G-3 guard: the official write is a compare-and-set (updateMany) after a per-student transaction lock.
    $executeRaw: async () => 1,
    homeworkSubmission: {
      update: m.txSubmissionUpdate,
      updateMany: async (args: unknown) => { await m.txSubmissionUpdate(args); return { count: 1 }; },
      findMany: async () => [...m.otherScores, m.txSubmissionUpdate.mock.calls.at(-1)?.[0]?.data?.teacherScore].filter((s) => typeof s === "number").map((teacherScore) => ({ teacherScore })),
    },
    grade: { findFirst: async () => m.existingGrade, update: m.txGradeUpdate, create: m.txGradeCreate },
    // G-3 revision fence: no prior official audit for these synthetic submissions.
    auditLog: { create: vi.fn(), findFirst: async () => null, findMany: async () => [] },
  };
  m.tx = tx;
  return { prisma: {
    class: { findUnique: async ({ where }: { where: { id: string } }) => m.classes[where.id] ?? null },
    teacherAssignment: { findMany: async ({ where }: { where: Record<string, unknown> }) => m.assignments.filter((r) => Object.entries(where).every(([k, v]) => (r as Record<string, unknown>)[k] === v)) },
    homeworkSubmission: {
      findUnique: async ({ where }: { where: { id: string } }) => (m.submission && m.submission.id === where.id ? { ...m.submission, submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] } : null),
      update: m.outerWrite, findMany: async () => [],
    },
    grade: { findFirst: async () => m.existingGrade, update: m.outerWrite, create: m.outerWrite },
    $transaction: async (fn: (client: unknown) => Promise<unknown>) => fn(tx),
  } };
});

import { homeworkWork } from "@/lib/gam/seenWork";
import { POST } from "@/app/api/homework/grade/route";

const T = (id: string, schoolId: string | null = "school-A"): Actor => ({ id, role: "TEACHER", schoolId });
const ADMIN: Actor = { id: "admin-A", role: "ADMIN", schoolId: "school-A" };
const grade = async (actor: Actor, body: Record<string, unknown> = { submissionId: "sub-1", teacherScore: 95, teacherNotes: "Good", expectedTeacherScore: null, expectedRevision: null }) => {
  m.actor = actor;
  const res = await POST({ json: async () => ({ seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }), ...body }) } as never);
  return res.status;
};
const noWrites = () => {
  expect(m.txSubmissionUpdate).not.toHaveBeenCalled(); expect(m.txGradeUpdate).not.toHaveBeenCalled(); expect(m.txGradeCreate).not.toHaveBeenCalled();
  expect(m.outerWrite).not.toHaveBeenCalled(); expect(m.audit).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  m.classes = { "class-A": { schoolId: "school-A", teacherId: "teacher-A" }, "class-B": { schoolId: "school-B", teacherId: "teacher-B" }, "class-N": { schoolId: "school-A", teacherId: null } };
  m.assignments = []; m.otherScores = [80]; m.existingGrade = null;
  m.submission = { id: "sub-1", studentId: "stu-A", teacherScore: null, Homework: { classId: "class-A" } };
  m.txSubmissionUpdate.mockImplementation(async (args: { data: Record<string, unknown> }) => ({ id: "sub-1", studentId: "stu-A", ...args.data, Homework: { classId: m.submission!.Homework.classId } }));
  m.txGradeUpdate.mockResolvedValue({ id: "grade-1" }); m.txGradeCreate.mockResolvedValue({ id: "grade-new" });
  m.audit.mockResolvedValue(undefined);
});

describe("who may write the official grade", () => {
  it("the class teacher: one transaction writes the submission, the Grade (formula unchanged) and the audit", async () => {
    expect(await grade(T("teacher-A"))).toBe(200);
    expect(m.txSubmissionUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "sub-1", teacherScore: null, submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: { equals: ["Read"] } }, data: { teacherScore: 95, teacherNotes: "Good" } }));
    // mean(80, 95) = 87.5 -> 88, letter B: the existing formula
    expect(m.txGradeCreate).toHaveBeenCalledWith({ data: { classId: "class-A", studentId: "stu-A", percent: 88, letter: "B" } });
    expect(m.audit).toHaveBeenCalledTimes(1);
    const [entry, client] = m.audit.mock.calls[0];
    expect(client).toBe(m.tx);
    expect(entry).toMatchObject({ userId: "teacher-A", schoolId: "school-A", resourceType: "grade", resourceId: "grade-new", details: expect.objectContaining({
      basis: "CLASS_TEACHER", classId: "class-A", studentId: "stu-A", submissionId: "sub-1", previousPercent: null, newPercent: 88 }) });
    expect(m.outerWrite).not.toHaveBeenCalled();
  });
  it("an ADMIN of the class's school updates the existing Grade; the audit records the previous percent", async () => {
    m.existingGrade = { id: "grade-1", percent: 72 };
    expect(await grade(ADMIN)).toBe(200);
    expect(m.txGradeUpdate).toHaveBeenCalledWith({ where: { id: "grade-1" }, data: { percent: 88, letter: "B" } });
    expect(m.audit.mock.calls[0][0]).toMatchObject({ resourceType: "grade", resourceId: "grade-1" });
    expect(m.audit.mock.calls[0][0].details).toMatchObject({ basis: "SCHOOL_ADMIN", submissionId: "sub-1", previousPercent: 72, newPercent: 88 });
  });
  it.each([
    ["a same-school teacher of another class", () => {}],
    ["a MATH co-teacher of the class (official grades are not D1 assessment review)", () => { m.assignments = [{ schoolId: "school-A", teacherId: "teacher-co", classId: "class-A", subject: "MATH" }]; }],
  ])("%s is refused (403) before any write", async (_, arrange) => {
    arrange();
    expect(await grade(T("teacher-co"))).toBe(403);
    noWrites();
  });
  it("a class with no teacherId: a teacher is refused, the school ADMIN may grade", async () => {
    m.submission = { ...m.submission!, Homework: { classId: "class-N" } };
    expect(await grade(T("teacher-A"))).toBe(403);
    noWrites();
    expect(await grade(ADMIN)).toBe(200);
  });
  it.each([["the school-A ADMIN", ADMIN], ["a school-A teacher who is class-B's recorded teacher", T("teacher-B")]])(
    "another school's class is refused for %s, before any write", async (_, actor) => {
      m.submission = { ...m.submission!, Homework: { classId: "class-B" } };
      expect(await grade(actor)).toBe(403);
      noWrites();
    });
});

describe("failure handling", () => {
  it("an unknown submission is 404, without writes", async () => {
    expect(await grade(T("teacher-A"), { submissionId: "nope", teacherScore: 50, expectedTeacherScore: null, expectedRevision: null })).toBe(404);
    noWrites();
  });
  it("invalid input is 400 before any read", async () => {
    expect(await grade(T("teacher-A"), { submissionId: "sub-1", teacherScore: 101, expectedTeacherScore: null, expectedRevision: null })).toBe(400);
    noWrites();
  });
  it("if the audit cannot be written, the request fails (the transaction does not commit)", async () => {
    m.audit.mockRejectedValueOnce(new Error("audit_log_unavailable"));
    expect(await grade(T("teacher-A"))).toBe(500);
  });
});
