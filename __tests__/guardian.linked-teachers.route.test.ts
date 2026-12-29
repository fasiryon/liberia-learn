import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireRole = vi.hoisted(() => vi.fn());
const mockStudentGuardianFindMany = vi.hoisted(() => vi.fn());
const mockEnrollmentFindMany = vi.hoisted(() => vi.fn());
const mockUserFindMany = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireRole: mockRequireRole,
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    studentGuardian: { findMany: mockStudentGuardianFindMany },
    enrollment: { findMany: mockEnrollmentFindMany },
    user: { findMany: mockUserFindMany },
  },
}));

describe("GET /api/guardian/linked-teachers", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mockRequireRole.mockResolvedValue({ id: "guardian-1", role: "GUARDIAN" });
    mockStudentGuardianFindMany.mockResolvedValue([
      { studentId: "student-1", student: { currentGrade: 4, user: { name: "Ada", schoolId: "school-1" } } },
    ]);
  });

  it("returns one recipient per teacher when a child has multiple teachers", async () => {
    // student-1 is enrolled in two classes with different teachers
    mockEnrollmentFindMany.mockResolvedValue([
      { studentId: "student-1", Class: { teacherId: "teacher-A", schoolId: "school-1" } },
      { studentId: "student-1", Class: { teacherId: "teacher-B", schoolId: "school-1" } },
    ]);
    mockUserFindMany.mockResolvedValue([
      { id: "teacher-A", name: "Mr. Cole", schoolId: "school-1" },
      { id: "teacher-B", name: "Ms. Toe", schoolId: "school-1" },
    ]);

    const { GET } = await import("@/app/api/guardian/linked-teachers/route");
    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toHaveLength(2);
    const teacherNames = body.map((r: { teacherName: string }) => r.teacherName).sort();
    expect(teacherNames).toEqual(["Mr. Cole", "Ms. Toe"]);
    expect(body.every((r: { studentId: string }) => r.studentId === "student-1")).toBe(true);
  }, 15_000);

  it("does not dedupe enrollments by studentId (so every teacher is reachable)", async () => {
    mockEnrollmentFindMany.mockResolvedValue([]);
    mockUserFindMany.mockResolvedValue([]);

    const { GET } = await import("@/app/api/guardian/linked-teachers/route");
    await GET();

    const callArg = mockEnrollmentFindMany.mock.calls[0]?.[0] ?? {};
    expect(callArg.distinct).toBeUndefined();
  }, 15_000);

  it("collapses duplicate teacher rows for the same student", async () => {
    mockEnrollmentFindMany.mockResolvedValue([
      { studentId: "student-1", Class: { teacherId: "teacher-A", schoolId: "school-1" } },
      { studentId: "student-1", Class: { teacherId: "teacher-A", schoolId: "school-1" } },
    ]);
    mockUserFindMany.mockResolvedValue([{ id: "teacher-A", name: "Mr. Cole", schoolId: "school-1" }]);

    const { GET } = await import("@/app/api/guardian/linked-teachers/route");
    const response = await GET();
    const body = await response.json();

    expect(body).toHaveLength(1);
    expect(body[0].teacherName).toBe("Mr. Cole");
  }, 15_000);

  it("in the showcase lists only teachers of each child's own grade; an ordinary school lists them all", async () => {
    const child = (id: string, currentGrade: number, schoolId: string) => ({ studentId: id, student: { currentGrade, user: { name: id, schoolId } } });
    const rows = (schoolId: string) => {
      mockEnrollmentFindMany.mockResolvedValue([
        { studentId: "four", Class: { teacherId: "teacher-A", gradeLevel: 4, schoolId } },
        { studentId: "four", Class: { teacherId: "teacher-B", gradeLevel: 9, schoolId } },
        { studentId: "four", Class: { teacherId: "teacher-C", gradeLevel: null, schoolId } },
        { studentId: "nine", Class: { teacherId: "teacher-B", gradeLevel: 9, schoolId } },
      ]);
      mockUserFindMany.mockResolvedValue(["teacher-A", "teacher-B", "teacher-C"].map((id) => ({ id, name: id, schoolId })));
    };
    const { GET } = await import("@/app/api/guardian/linked-teachers/route");
    const pairs = async () => (await (await GET()).json()).map((row: { studentId: string; teacherId: string }) => `${row.studentId}:${row.teacherId}`);

    rows("demo-world-school-a"); mockStudentGuardianFindMany.mockResolvedValue([child("four", 4, "demo-world-school-a"), child("nine", 9, "demo-world-school-a")]);
    expect(await pairs()).toEqual(["four:teacher-A", "nine:teacher-B"]);
    expect(mockUserFindMany.mock.calls[0][0].where.id.in).toEqual(["teacher-A", "teacher-B"]);

    rows("school-1"); mockStudentGuardianFindMany.mockResolvedValue([child("four", 4, "school-1"), child("nine", 9, "school-1")]);
    expect(await pairs()).toHaveLength(4);
  }, 15_000);

  it("leaves out the school a child has left, a teacher who has left, and a child without a school", async () => {
    const child = (id: string, schoolId: string | null) => ({ studentId: id, student: { currentGrade: 4, user: { name: id, schoolId } } });
    mockStudentGuardianFindMany.mockResolvedValue([child("moved", "school-2"), child("stayed", "school-1"), child("none", null)]);
    mockEnrollmentFindMany.mockResolvedValue([
      { studentId: "moved", Class: { teacherId: "old", schoolId: "school-1" } },
      { studentId: "moved", Class: { teacherId: "new", schoolId: "school-2" } },
      { studentId: "moved", Class: { teacherId: "gone", schoolId: "school-2" } },
      { studentId: "stayed", Class: { teacherId: "old", schoolId: "school-1" } },
      { studentId: "none", Class: { teacherId: "old", schoolId: "school-1" } },
    ]);
    mockUserFindMany.mockResolvedValue([{ id: "old", name: "Old", schoolId: "school-1" }, { id: "new", name: "New", schoolId: "school-2" }, { id: "gone", name: "Gone", schoolId: "school-9" }]);
    const { GET } = await import("@/app/api/guardian/linked-teachers/route");
    expect((await (await GET()).json()).map((row: { studentId: string; teacherId: string }) => `${row.studentId}:${row.teacherId}`)).toEqual(["moved:new", "stayed:old"]);
  }, 15_000);
});
