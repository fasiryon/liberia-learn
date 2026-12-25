import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRequireUser = vi.hoisted(() => vi.fn());
const mockIsMoePortalEnabled = vi.hoisted(() => vi.fn());
const mockGetSchoolExportMetrics = vi.hoisted(() => vi.fn());
const mockLogStudentCohortExport = vi.hoisted(() => vi.fn());
const mockLogDataAccess = vi.hoisted(() => vi.fn());
const mockStudentFindMany = vi.hoisted(() => vi.fn());
const mockSchoolCount = vi.hoisted(() => vi.fn());
const mockStudentCount = vi.hoisted(() => vi.fn());
const mockAuditLogFindMany = vi.hoisted(() => vi.fn());
const mockExamAttemptFindMany = vi.hoisted(() => vi.fn());
const mockStudentProgressTotalCount = vi.hoisted(() => vi.fn());
const mockInterventionRecommendationCount = vi.hoisted(() => vi.fn());
const mockSchoolFindUnique = vi.hoisted(() => vi.fn());
const mockProgressGroupBy = vi.hoisted(() => vi.fn());
const mockSubmissionGroupBy = vi.hoisted(() => vi.fn());
const mockAttendanceGroupBy = vi.hoisted(() => vi.fn());
const mockPlacementGroupBy = vi.hoisted(() => vi.fn());
const mockRecommendationGroupBy = vi.hoisted(() => vi.fn());
const mockSchoolFindMany = vi.hoisted(() => vi.fn());
const mockStudentGuardianFindMany = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireUser: mockRequireUser,
}));

vi.mock("@/lib/serverFlags", () => ({
  isMoePortalEnabled: mockIsMoePortalEnabled,
}));
vi.mock("@/lib/dataAccess/logDataAccess", () => ({
  logDataAccess: mockLogDataAccess,
}));

vi.mock("@/lib/moe/exportUtils", async () => {
  const actual = await vi.importActual<typeof import("@/lib/moe/exportUtils")>(
    "@/lib/moe/exportUtils"
  );
  return {
    ...actual,
    getSchoolExportMetrics: mockGetSchoolExportMetrics,
    logStudentCohortExport: mockLogStudentCohortExport,
    requireMoeExportUser: vi.fn(async () => {
      const user = await mockRequireUser();
      if (user.role !== "MOE_OFFICIAL" && !user.isPlatformAdmin) {
        throw Object.assign(new Error("Forbidden"), { status: 403 });
      }
      return user;
    }),
  };
});

vi.mock("@/lib/db", () => ({
  prisma: {
    student: { findMany: mockStudentFindMany, count: mockStudentCount },
    studentGuardian: { findMany: mockStudentGuardianFindMany },
    studentProgress: { count: mockStudentProgressTotalCount, groupBy: mockProgressGroupBy },
    assignmentSubmission: { groupBy: mockSubmissionGroupBy },
    attendance: { groupBy: mockAttendanceGroupBy },
    placementTest: { groupBy: mockPlacementGroupBy },
    school: { count: mockSchoolCount, findMany: mockSchoolFindMany, findUnique: mockSchoolFindUnique },
    auditLog: { findMany: mockAuditLogFindMany },
    examAttempt: { findMany: mockExamAttemptFindMany },
    interventionRecommendation: { count: mockInterventionRecommendationCount, groupBy: mockRecommendationGroupBy },
  },
}));

describe("MOE export routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsMoePortalEnabled.mockReturnValue(true);
    mockRequireUser.mockResolvedValue({
      id: "moe-1",
      role: "MOE_OFFICIAL",
      isPlatformAdmin: false,
    });
    mockGetSchoolExportMetrics.mockResolvedValue([
      {
        schoolId: "school-1",
        schoolName: "Capitol Hill Academy",
        county: "Montserrado",
        district: "Greater Monrovia",
        totalStudents: 100,
        activeStudents: 80,
        avgLessonCompletionPct: 72.5,
        avgExamScore: 68.2,
        placementTestsCompleted: 44,
        interventionRatePct: 12.3,
        guardianEngagementPct: 61.5,
      },
    ]);
    mockStudentFindMany.mockResolvedValue([
      {
        id: "student-1",
        userId: "user-1",
        user: { schoolId: "school-1" },
        currentGrade: 6,
        placementTests: [{ band: "G4_6" }],
        examAttempts: [{ score: 0.8 }],
        assignmentSubmissions: [{ id: "sub-1" }],
        attendance: [{ status: "PRESENT" }, { status: "ABSENT" }],
        interventionRecommendations: [{ id: "ir-1" }],
      },
    ]);
    mockStudentGuardianFindMany.mockResolvedValue([
      {
        studentId: "student-1",
        student: {
          user: {
            schoolId: "school-1",
          },
        },
      },
    ]);
    mockSchoolFindUnique.mockResolvedValue({ name: "Capitol Hill Academy" });
    for (const groupBy of [mockProgressGroupBy, mockSubmissionGroupBy, mockAttendanceGroupBy, mockPlacementGroupBy, mockRecommendationGroupBy]) groupBy.mockResolvedValue([]);
    mockSchoolCount.mockResolvedValue(12);
    mockStudentCount.mockResolvedValue(800);
    mockAuditLogFindMany.mockResolvedValue([{ userId: "student-user-1" }]);
    mockExamAttemptFindMany.mockResolvedValue([]);
    mockStudentProgressTotalCount.mockResolvedValue(300);
    mockInterventionRecommendationCount.mockResolvedValue(33);
    mockSchoolFindMany.mockResolvedValue([
      {
        id: "school-1",
        district: "Montserrado",
      },
    ]);
    mockLogDataAccess.mockResolvedValue(undefined);
  });

  it("returns national CSV", async () => {
    const { GET } = await import("@/app/api/moe/export/national/route");
    const response = await GET();
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/csv");
    expect(response.headers.get("Content-Disposition")).toContain(
      "liberialearn-national-export-"
    );
    expect(body).toContain("School Name");
    expect(body).toContain("Capitol Hill Academy");
    expect(body).not.toContain("student-1");
    expect(mockLogDataAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resourceType: "moe_export", resourceId: "national", scope: "national" })
    );
  });

  it("returns district CSV", async () => {
    const { GET } = await import("@/app/api/moe/export/district/[district]/route");
    const response = await GET(new Request("http://localhost"), {
      params: { district: "Montserrado" },
    });
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(mockGetSchoolExportMetrics).toHaveBeenCalledWith("Montserrado");
    expect(body).toContain("Capitol Hill Academy");
    expect(mockLogDataAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resourceType: "moe_export", resourceId: "Montserrado", scope: "district" })
    );
  });

  const school = async () => {
    const { GET } = await import("@/app/api/moe/export/school/[schoolId]/route");
    return GET(new Request("http://localhost"), { params: { schoolId: "school-1" } });
  };
  const pupils = (count: number, each: (index: number) => object) =>
    Array.from({ length: count }, (_, i) => ({ studentId: `student-${i + 1}`, ...each(i) }));

  it("gives one line of totals for a school, never one line for a pupil, and logs who took it", async () => {
    mockStudentCount.mockResolvedValue(30);
    mockProgressGroupBy.mockResolvedValue(pupils(6, () => ({ _count: { _all: 4 } })));
    mockExamAttemptFindMany.mockResolvedValue(pupils(5, (i) => ({ score: i === 0 ? 0 : 1 })));
    mockSubmissionGroupBy.mockResolvedValue(pupils(8, () => ({ _count: { _all: 2 } })));
    mockAttendanceGroupBy.mockResolvedValue([
      ...pupils(5, () => ({ status: "PRESENT", _count: { _all: 8 } })),
      ...pupils(5, () => ({ status: "ABSENT", _count: { _all: 2 } })),
    ]);
    mockPlacementGroupBy.mockResolvedValue(pupils(7, () => ({})));
    mockRecommendationGroupBy.mockResolvedValue(pupils(5, () => ({})));

    const response = await school();
    const lines = (await response.text()).split("\n");
    expect(response.status).toBe(200);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('"School Name","Pupils","Lessons Completed","Avg Exam Score","Assignments Submitted","Attendance Rate %","Pupils With A Placement Test","Pupils Waiting For Support","Export Date"');
    expect(lines[1]).toMatch(/^"Capitol Hill Academy","30","24","80","16","80","7","5","\d{4}-\d\d-\d\d"$/);
    expect(lines.join()).not.toMatch(/student-\d|Student ID|Band/);
    expect(mockLogStudentCohortExport).toHaveBeenCalledWith({ userId: "moe-1", schoolId: "school-1" });
    expect(mockLogDataAccess).toHaveBeenCalledWith(expect.objectContaining({ userId: "moe-1", schoolId: "school-1", scope: "school" }));
  });

  it("hides each result that fewer than five pupils stand behind, however many tries they made", async () => {
    mockStudentCount.mockResolvedValue(30);
    mockProgressGroupBy.mockResolvedValue(pupils(4, () => ({ _count: { _all: 9 } })));
    mockExamAttemptFindMany.mockResolvedValue([...pupils(4, () => ({ score: 1 })), ...pupils(4, () => ({ score: 1 }))]);
    mockSubmissionGroupBy.mockResolvedValue(pupils(1, () => ({ _count: { _all: 9 } })));
    mockAttendanceGroupBy.mockResolvedValue([
      ...pupils(4, () => ({ status: "PRESENT", _count: { _all: 8 } })),
      ...pupils(4, () => ({ status: "ABSENT", _count: { _all: 2 } })),
    ]);
    mockPlacementGroupBy.mockResolvedValue(pupils(4, () => ({})));
    mockRecommendationGroupBy.mockResolvedValue(pupils(1, () => ({})));
    const hidden = '"Too few pupils to show"';
    expect(await (await school()).text()).toContain(`"Capitol Hill Academy","30",${Array(6).fill(hidden).join(",")},"`);
  });

  it("counts nothing as 0, and leaves an average empty when there was nothing to measure", async () => {
    expect(await (await school()).text()).toContain('"Capitol Hill Academy","800","0","","0","","0","0","');
  });

  it("answers not found for a school that does not exist", async () => {
    mockSchoolFindUnique.mockResolvedValue(null);
    const response = await school();
    expect(response.status).toBe(404);
    expect(mockLogStudentCohortExport).not.toHaveBeenCalled();
  });

  it("refuses the school file to everybody else", async () => {
    mockRequireUser.mockResolvedValueOnce({ id: "admin-1", role: "ADMIN", isPlatformAdmin: false });
    expect((await school()).status).toBe(403);
    expect(mockStudentCount).not.toHaveBeenCalled();
  });

  it("blocks exports for non-MOE, non-platform users", async () => {
    mockRequireUser.mockResolvedValueOnce({
      id: "teacher-1",
      role: "TEACHER",
      isPlatformAdmin: false,
    });
    const { GET } = await import("@/app/api/moe/export/national/route");
    const response = await GET();
    expect(response.status).toBe(403);
  });

  it("returns printable summary HTML", async () => {
    const { GET } = await import("@/app/api/moe/export/summary-pdf/route");
    const response = await GET();
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    expect(body).toContain("National Education Platform Summary Report");
    expect(body).not.toContain("<script>");
  });

  it("leaves a cell empty when there was nothing to measure, and keeps a real 0", async () => {
    mockGetSchoolExportMetrics.mockResolvedValue([{ schoolId: "s", schoolName: "New School", county: "Bomi", district: "Bomi", totalStudents: 12, activeStudents: 0, avgLessonCompletionPct: 0, avgExamScore: null, placementTestsCompleted: 0, interventionRatePct: 0, guardianEngagementPct: null }]);
    const { GET } = await import("@/app/api/moe/export/national/route");
    expect(await (await GET()).text()).toContain('"New School","Bomi","Bomi","12","0","0","","0","0",""');
  });

  it("says No data yet in the summary when no exam was taken", async () => {
    mockExamAttemptFindMany.mockResolvedValue([]);
    const { GET } = await import("@/app/api/moe/export/summary-pdf/route");
    const body = await (await GET()).text();
    expect(body).toContain("No data yet");
    expect(body).not.toContain("0%</div></div>");
  });
});
