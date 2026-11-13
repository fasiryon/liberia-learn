import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireRole = vi.hoisted(() => vi.fn());
const mockStudentFindUnique = vi.hoisted(() => vi.fn());
const mockAssignmentFindUnique = vi.hoisted(() => vi.fn());
const mockAssignmentSubmissionCreate = vi.hoisted(() => vi.fn());
const mockAssignmentSubmissionUpdate = vi.hoisted(() => vi.fn());
const mockAssignmentSubmissionLoad = vi.hoisted(() => vi.fn());
const mockTeacherActionFindMany = vi.hoisted(() => vi.fn());
const mockLogAudit = vi.hoisted(() => vi.fn());
const mockNotifyAssignmentSubmitted = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({ requireRole: mockRequireRole }));
vi.mock("@/lib/db", () => {
  const client = {
    student: { findUnique: mockStudentFindUnique },
    assignment: { findUnique: mockAssignmentFindUnique },
    assignmentSubmission: { createMany: mockAssignmentSubmissionCreate, updateMany: mockAssignmentSubmissionUpdate, findUniqueOrThrow: mockAssignmentSubmissionLoad },
    teacherAction: { findMany: mockTeacherActionFindMany },
  };
  return { prisma: { ...client, $transaction: async (run: (tx: typeof client) => Promise<unknown>) => run(client) } };
});
vi.mock("@/lib/audit", () => ({ logAuditRequired: mockLogAudit }));
vi.mock("@/lib/ai/homeworkGrader", () => ({ gradeHomework: vi.fn().mockRejectedValue(new Error("Provider disabled in tests")) }));
vi.mock("@/lib/assignment-notifications", () => ({
  notifyAssignmentSubmitted: mockNotifyAssignmentSubmitted,
}));

describe("POST /api/student/assignments/[id]/submit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireRole.mockResolvedValue({ id: "user-1", role: "STUDENT", schoolId: "school-1" });
    mockStudentFindUnique.mockResolvedValue({
      id: "student-1",
      user: { name: "Student One", schoolId: "school-1" },
      enrollments: [{ classId: "class-1" }],
    });
    mockAssignmentFindUnique.mockResolvedValue({
      id: "assignment-1",
      title: "Essay",
      classId: "class-1",
      Class: { id: "class-1", schoolId: "school-1", School: { name: "Capitol Hill Academy" } },
    });
    mockAssignmentSubmissionCreate.mockResolvedValue({ count: 1 });
    mockAssignmentSubmissionUpdate.mockResolvedValue({ count: 1 });
    mockAssignmentSubmissionLoad.mockResolvedValue({ id: "submission-1", turnedInAt: new Date("2026-03-13T12:00:00.000Z") });
    mockTeacherActionFindMany.mockResolvedValue([]);
    mockLogAudit.mockResolvedValue(undefined);
    mockNotifyAssignmentSubmitted.mockResolvedValue(undefined);
  });

  it("submits the assignment and attempts guardian notification", async () => {
    const { POST } = await import("@/app/api/student/assignments/[id]/submit/route");
    const response = await POST(
      new Request("http://localhost/api/student/assignments/assignment-1/submit", {
        method: "POST",
        body: JSON.stringify({ content: "My assignment response" }),
        headers: { "Content-Type": "application/json" },
      }) as any,
      { params: { id: "assignment-1" } }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true, submissionId: "submission-1" });
    expect(mockNotifyAssignmentSubmitted).toHaveBeenCalledOnce();
  });

  it("returns 403 when the student is not enrolled in the assignment class", async () => {
    mockStudentFindUnique.mockResolvedValue({
      id: "student-1",
      user: { name: "Student One", schoolId: "school-1" },
      enrollments: [{ classId: "class-2" }],
    });

    const { POST } = await import("@/app/api/student/assignments/[id]/submit/route");
    const response = await POST(
      new Request("http://localhost/api/student/assignments/assignment-1/submit", {
        method: "POST",
        body: JSON.stringify({ content: "My assignment response" }),
        headers: { "Content-Type": "application/json" },
      }) as any,
      { params: { id: "assignment-1" } }
    );

    expect(response.status).toBe(403);
    expect(mockAssignmentSubmissionCreate).not.toHaveBeenCalled();
  });

  it("returns 403 when the assignment targets another student", async () => {
    mockTeacherActionFindMany.mockResolvedValue([
      {
        targetId: "assignment-1",
        metadata: { targetStudentIds: ["student-2"] },
      },
    ]);

    const { POST } = await import("@/app/api/student/assignments/[id]/submit/route");
    const response = await POST(
      new Request("http://localhost/api/student/assignments/assignment-1/submit", {
        method: "POST",
        body: JSON.stringify({ content: "My assignment response" }),
        headers: { "Content-Type": "application/json" },
      }) as any,
      { params: { id: "assignment-1" } }
    );

    expect(response.status).toBe(403);
    expect(mockAssignmentSubmissionCreate).not.toHaveBeenCalled();
  });

  it("does not fail submission when guardian notification throws", async () => {
    mockNotifyAssignmentSubmitted.mockRejectedValue(new Error("sms down"));

    const { POST } = await import("@/app/api/student/assignments/[id]/submit/route");
    const response = await POST(
      new Request("http://localhost/api/student/assignments/assignment-1/submit", {
        method: "POST",
        body: JSON.stringify({ content: "My assignment response" }),
        headers: { "Content-Type": "application/json" },
      }) as any,
      { params: { id: "assignment-1" } }
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true, submissionId: "submission-1" });
    expect(mockAssignmentSubmissionCreate).toHaveBeenCalledOnce();
  });
});
