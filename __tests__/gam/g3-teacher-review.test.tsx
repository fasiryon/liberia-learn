/**
 * GAM G-3 teacher review (founder-approved 2026-11-05, COS-DISPATCH-20261105-FACTORY-PROOF-AND-GAM.md).
 *
 * Contract:
 *  - GET /api/teacher/classes/[classId]/homework-review is class-scoped through the REAL authorizeClassAccess
 *    (class.assessment.review, no subject): only the class teacher or a school ADMIN of the class's school. Homework has
 *    no subject binding, so a subject-assigned co-teacher is refused (subject_required), as are unassigned and
 *    cross-school viewers, with 403 before any submission read (Atlas G-3 REVISE P2-2: scope limited, not widened).
 *    Responses are private, no-store and bounded.
 *  - The AI homework score is returned only as a PROVISIONAL suggestion, never as the official mark. The official mark
 *    is the teacher's score (teacherScore). `canGradeOfficial` reflects class.grade.official (class teacher or school
 *    ADMIN only).
 *  - The teacher approves the AI suggestion or overrides it through the existing POST /api/homework/grade
 *    (AT-GRADE-01-HW 2786bcd8 composed). Only that teacher action is official-eligible: the AI score is never written
 *    to the legacy Grade row.
 *  - The screen labels the AI score PROVISIONAL, offers Approve/Override only to an official grader on an unscored
 *    submission, and shows formative practice read-only (not graded), degrading when it is not enabled.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const m = vi.hoisted(() => ({
  requireRole: vi.fn(),
  requireTenant: vi.fn(),
  classFindUnique: vi.fn(),
  assignmentFindMany: vi.fn(),
  findMany: vi.fn(),
  findUnique: vi.fn(),
  tx: {
    // Typed parameter so mock.calls[n][0] is the updateMany argument (ci types: an untyped mock's calls are []).
    homeworkSubmission: { update: vi.fn(), updateMany: vi.fn(async (_args: { where: Record<string, unknown>; data: Record<string, unknown> }) => ({ count: 1 })), findMany: vi.fn() },
    $executeRaw: vi.fn(async () => 1),
    auditLog: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    grade: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
  logAuditRequired: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireRole: m.requireRole }));
vi.mock("@/lib/tenant", () => ({ requireTenant: m.requireTenant }));
vi.mock("@/lib/audit", () => ({ logAuditRequired: m.logAuditRequired }));
vi.mock("@/lib/db", async () => {
  const { lockedAuthorityReads } = await import("../helpers/lockedAuthorityTx");
  return {
  prisma: {
    homeworkSubmission: { findMany: m.findMany, findUnique: m.findUnique },
    // The real class authority service reads these two.
    class: { findUnique: m.classFindUnique },
    teacherAssignment: { findMany: m.assignmentFindMany },
    auditLog: { findMany: vi.fn(async () => []) }, // official revisions: none yet
    // The transaction also answers the locked authority reads, from the same class/assignment mocks and the session actor.
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({ ...lockedAuthorityReads({ user: async () => m.requireRole.mock.results.at(-1)?.value,
      cls: (args) => m.classFindUnique(args), assignments: (args) => m.assignmentFindMany(args) }), ...m.tx })),
  },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { homeworkWork } from "@/lib/gam/seenWork";
import { GET } from "@/app/api/teacher/classes/[classId]/homework-review/route";
import { POST as gradePOST } from "@/app/api/homework/grade/route";
import {
  PROVISIONAL_LABEL,
  approveAiSuggestionRequest,
  overrideRequest,
  type HomeworkReviewRow,
} from "@/lib/gam/teacherReview";
import { TeacherReviewBoard } from "@/components/teacher/TeacherReviewBoard";

const teacher = { id: "t1", role: "TEACHER", schoolId: "s1" };
const call = (classId = "c1") => GET(new Request(`http://localhost/api/teacher/classes/${classId}/homework-review`), { params: { classId } });
const row = (over: Record<string, unknown> = {}) => ({
  id: "sub1",
  homeworkId: "hw1",
  studentId: "st1",
  submittedAt: new Date("2026-11-05T10:00:00Z"),
  aiScore: 82.6,
  aiFeedback: { feedback: "Good work on fractions." },
  aiReviewed: false,
  teacherScore: null,
  teacherNotes: null,
  Homework: { title: "Fractions practice", classId: "c1" },
  Student: { user: { name: "Ada K." } },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.requireRole.mockResolvedValue(teacher);
  m.requireTenant.mockResolvedValue({ schoolId: "s1" });
  // Class c1 of school s1, taught by t1. Real authority decisions follow from these rows.
  m.classFindUnique.mockResolvedValue({ schoolId: "s1", teacherId: "t1" });
  m.assignmentFindMany.mockResolvedValue([]);
  m.findMany.mockResolvedValue([row()]);
});

describe("GET /api/teacher/classes/[classId]/homework-review", () => {
  it("refuses a cross-school viewer before reading submissions", async () => {
    m.classFindUnique.mockResolvedValue({ schoolId: "s2", teacherId: "x" });
    const res = await call();
    expect(res.status).toBe(403);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it("refuses an unassigned same-school teacher before reading submissions", async () => {
    m.classFindUnique.mockResolvedValue({ schoolId: "s1", teacherId: "someone-else" });
    expect((await call()).status).toBe(403);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it("refuses a subject-assigned co-teacher (homework has no subject binding): scope is class teacher / school admin", async () => {
    m.classFindUnique.mockResolvedValue({ schoolId: "s1", teacherId: "someone-else" });
    m.assignmentFindMany.mockResolvedValue([{ subject: "MATH" }]);
    expect((await call()).status).toBe(403);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it("admits the school ADMIN of the class's school with official authority", async () => {
    m.requireRole.mockResolvedValue({ id: "a1", role: "ADMIN", schoolId: "s1" });
    m.classFindUnique.mockResolvedValue({ schoolId: "s1", teacherId: "someone-else" });
    const body = await (await call()).json();
    expect(body.canGradeOfficial).toBe(true);
    expect(body.submissions).toHaveLength(1);
  });

  it("the route policy declares the real scope and no co-teacher review", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("app/api/teacher/classes/[classId]/homework-review/route.ts", "utf8").split(/\r?\n/)[0];
    expect(src).toMatch(/class teacher or a school ADMIN/);
    expect(src).not.toMatch(/co-teacher may|subject-assigned co-teacher,/);
  });

  it("passes through an unauthenticated session as 401", async () => {
    m.requireRole.mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));
    expect((await call()).status).toBe(401);
    expect(m.findMany).not.toHaveBeenCalled();
  });

  it("returns the AI score only as a PROVISIONAL suggestion, never as the official mark", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = await res.json();
    expect(body.provisionalLabel).toBe(PROVISIONAL_LABEL);
    expect(body.canGradeOfficial).toBe(true);
    const [s] = body.submissions as HomeworkReviewRow[];
    expect(s).toMatchObject({ submissionId: "sub1", homeworkTitle: "Fractions practice", studentName: "Ada K." });
    expect(s.ai).toEqual({ score: 82.6, feedback: "Good work on fractions.", status: "PROVISIONAL" });
    expect(s.official).toBeNull();
    expect(s.seenWork).toBe(homeworkWork(row() as never));
  });

  it("reports the teacher score as the official mark once the teacher has acted", async () => {
    m.findMany.mockResolvedValue([row({ teacherScore: 70, teacherNotes: "Show your working" })]);
    const [s] = (await (await call()).json()).submissions as HomeworkReviewRow[];
    expect(s.official).toEqual({ score: 70, notes: "Show your working", status: "TEACHER_SCORED" });
    expect(s.ai?.status).toBe("PROVISIONAL");
  });


  it("reads only this class's submissions, bounded", async () => {
    await call("c9");
    const args = m.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ Homework: { classId: "c9" } });
    expect(args.take).toBeGreaterThan(0);
    expect(args.take).toBeLessThanOrEqual(200);
  });
});

describe("approve / override requests (through POST /api/homework/grade)", () => {
  const ai = { submissionId: "sub1", seenWork: "the-work-shown", ai: { score: 82.6, feedback: "x", status: "PROVISIONAL" as const }, official: null } as HomeworkReviewRow;

  it("approve sends the teacher's adoption of the AI suggestion as the teacher score", () => {
    expect(approveAiSuggestionRequest(ai)).toEqual({ url: "/api/homework/grade", body: { submissionId: "sub1", teacherScore: 83, teacherNotes: null, expectedTeacherScore: null, expectedRevision: null, seenWork: "the-work-shown" } });
  });
  it("approve is unavailable without an AI suggestion", () => {
    expect(() => approveAiSuggestionRequest({ ...ai, ai: null })).toThrow();
  });
  it("override validates 0..100 and carries the teacher's notes", () => {
    expect(overrideRequest(ai, "64", " Check step 2 ")).toEqual({ url: "/api/homework/grade", body: { submissionId: "sub1", teacherScore: 64, teacherNotes: "Check step 2", expectedTeacherScore: null, expectedRevision: null, seenWork: "the-work-shown" } });
    expect(() => overrideRequest(ai, "101", "")).toThrow();
    expect(() => overrideRequest(ai, "abc", "")).toThrow();
  });
});

describe("only the teacher action is official: the AI score never reaches Grade", () => {
  it("POST /api/homework/grade computes the official Grade from teacher scores only", async () => {
    m.findUnique.mockResolvedValue({ id: "sub1", submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"], teacherScore: null, Homework: { classId: "c1" } });
    m.tx.homeworkSubmission.update.mockResolvedValue({ studentId: "st1", Homework: { classId: "c1" } });
    // Another submission carries a high AI score but no teacher score: it must not count.
    m.tx.homeworkSubmission.findMany.mockImplementation(async (args: any) => {
      expect(args.where.teacherScore).toEqual({ not: null });
      return [{ teacherScore: 64 }];
    });
    m.tx.grade.findFirst.mockResolvedValue(null);
    m.tx.grade.create.mockResolvedValue({ id: "g1" });
    const res = await gradePOST(new Request("http://localhost/api/homework/grade", { method: "POST", body: JSON.stringify({ submissionId: "sub1", teacherScore: 64, expectedTeacherScore: null, expectedRevision: null, seenWork: homeworkWork({ submittedAt: new Date("2026-11-05T10:00:00.000Z"), answers: ["Read"] }) }) }));
    expect(res.status).toBe(200);
    expect(m.tx.grade.create).toHaveBeenCalledWith({ data: expect.objectContaining({ percent: 64 }) });
    const call = m.tx.homeworkSubmission.updateMany.mock.calls[0];
    expect(call).toBeDefined();
    expect(Object.keys(call![0].data)).not.toContain("aiScore");
  });
});

describe("TeacherReviewBoard", () => {
  const base: HomeworkReviewRow = {
    submissionId: "sub1", homeworkId: "hw1", homeworkTitle: "Fractions practice", studentId: "st1", studentName: "Ada K.",
    submittedAt: "2026-11-05T10:00:00.000Z", ai: { score: 82.6, feedback: "Good work", status: "PROVISIONAL" }, official: null,
  };
  const render = (props: Partial<React.ComponentProps<typeof TeacherReviewBoard>> = {}) =>
    renderToStaticMarkup(React.createElement(TeacherReviewBoard, { classId: "c1", canGradeOfficial: true, submissions: [base], formative: { state: "unavailable" }, ...props }));

  it("labels the AI score PROVISIONAL and offers Approve / Override to an official grader", () => {
    const html = render();
    expect(html).toContain(PROVISIONAL_LABEL);
    expect(html).toContain("83%");
    expect(html).toContain("Approve AI suggestion");
    expect(html).toContain("Override");
  });

  it("shows the official teacher mark and no approve action once scored", () => {
    const html = render({ submissions: [{ ...base, official: { score: 70, notes: null, status: "TEACHER_SCORED" } }] });
    expect(html).toContain("Official: 70%");
    expect(html).not.toContain("Approve AI suggestion");
  });

  it("hides grading actions from a reviewer without official authority", () => {
    const html = render({ canGradeOfficial: false });
    expect(html).not.toContain("Approve AI suggestion");
    expect(html).toContain("Only the class teacher or a school administrator can record the official mark.");
  });

  it("shows formative practice read-only, and says when it is not enabled", () => {
    expect(render()).toContain("Practice evidence is not enabled for this class.");
    // Shape of GET /api/teacher/classes/[classId]/preview-evidence (formative 1c47da0a, composed later by CoS).
    const html = render({ formative: { state: "ready", label: "Formative practice: not graded, not teacher-approved", responses: [{ id: "r1", studentName: "Ada K.", sceneId: "check-1", receivedAt: "2026-11-05T09:00:00.000Z", serverCheck: { sceneComplete: true } }] } });
    expect(html).toContain("Formative practice: not graded, not teacher-approved");
    expect(html).toContain("check-1");
    expect(html).toContain("Scene complete");
  });
});
