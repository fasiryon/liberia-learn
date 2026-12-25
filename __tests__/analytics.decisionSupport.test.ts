import { beforeEach, describe, expect, it, vi } from "vitest";

const mockClassFindMany = vi.hoisted(() => vi.fn());
const mockScheduledWorkFindMany = vi.hoisted(() => vi.fn());
const mockStudentProgressFindMany = vi.hoisted(() => vi.fn());
const mockAssessmentAttemptFindMany = vi.hoisted(() => vi.fn());
const mockLearningEventFindMany = vi.hoisted(() => vi.fn());
const mockStudentCount = vi.hoisted(() => vi.fn());
const mockSchoolFindMany = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({
  prisma: {
    class: { findMany: mockClassFindMany },
    scheduledWork: { findMany: mockScheduledWorkFindMany },
    studentProgress: { findMany: mockStudentProgressFindMany },
    assessmentAttempt: { findMany: mockAssessmentAttemptFindMany },
    learningEvent: { findMany: mockLearningEventFindMany },
    student: { count: mockStudentCount },
    school: { findMany: mockSchoolFindMany },
  },
}));

describe("decision support analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("builds school admin intelligence from scheduled work, progress, and attempts", async () => {
    mockClassFindMany.mockResolvedValue([
      {
        id: "class-1",
        name: "JSS 1A",
        subject: "MATH",
        teacherId: "teacher-1",
        Teacher: { id: "teacher-1", name: "Teacher One", email: "t1@example.com" },
        _count: { enrollments: 2 },
      },
    ]);
    mockScheduledWorkFindMany.mockResolvedValue([
      {
        id: "work-1",
        classId: "class-1",
        isDelivered: true,
        content: { subject: "MATH", payload: { subject: "MATH" } },
      },
      {
        id: "work-2",
        classId: "class-1",
        isDelivered: false,
        content: { subject: "MATH", payload: { subject: "MATH" } },
      },
    ]);
    mockStudentProgressFindMany.mockResolvedValue([
      { scheduledWorkId: "work-1", startedAt: new Date(), completedAt: new Date() },
      { scheduledWorkId: "work-1", startedAt: new Date(), completedAt: null },
    ]);
    mockAssessmentAttemptFindMany.mockResolvedValue([
      { classId: "class-1", subject: "MATH", score: 0.55 },
      { classId: "class-1", subject: "MATH", score: 0.65 },
    ]);
    mockLearningEventFindMany.mockResolvedValue([
      { studentId: "student-1" },
      { studentId: "student-2" },
    ]);
    mockStudentCount.mockResolvedValue(4);

    const { buildAdminSchoolIntelligence } = await import(
      "@/lib/analytics/decisionSupport"
    );

    const result = await buildAdminSchoolIntelligence({
      schoolId: "school-1",
      days: 30,
    });

    expect(result.engagementLevels).toMatchObject({
      totalStudents: 4,
      activeStudents: 2,
      activeRatePct: 50,
      lessonStarts: 2,
      lessonCompletions: 1,
      completionRatePct: 50,
    });
    expect(result.teacherEffectiveness[0]).toMatchObject({
      teacherId: "teacher-1",
      deliveryRatePct: 50,
      lessonCompletionRatePct: 25,
      averageQuizScorePct: 60,
    });
    expect(result.weakSubjects[0]).toMatchObject({ subject: "MATH" });
  });

  it("builds MOE decision intelligence without student-level leakage", async () => {
    mockSchoolFindMany.mockResolvedValue([
      {
        id: "school-1",
        name: "Central High",
        district: "Monrovia",
        districtId: "district-1",
        District: { id: "district-1", name: "Monrovia" },
        _count: { users: 10 },
      },
    ]);
    mockScheduledWorkFindMany.mockResolvedValue([
      {
        id: "work-1",
        isDelivered: true,
        class: { schoolId: "school-1" },
        content: { subject: "MATH", payload: { subject: "MATH" } },
      },
    ]);
    mockAssessmentAttemptFindMany.mockResolvedValue([
      ...[0.45, 0.45, 0.5, 0.55, 0.55].map((score, n) => ({ schoolId: "school-1", studentId: `student-${n}`, subject: "MATH", score })),
    ]);
    mockLearningEventFindMany.mockResolvedValue([
      { schoolId: "school-1", studentId: "student-1" },
      { schoolId: "school-1", studentId: "student-2" },
    ]);
    mockStudentCount.mockResolvedValue(10);

    const { buildMoeDecisionIntelligence } = await import(
      "@/lib/analytics/decisionSupport"
    );

    const result = await buildMoeDecisionIntelligence(30);

    expect(result.districtComparisons[0]).toMatchObject({
      districtName: "Monrovia",
      averageQuizScorePct: 50,
      deliveryRatePct: 100,
      activeRatePct: 20,
    });
    expect(result.subjectWeaknessHeatmap[0]).toMatchObject({
      subject: "MATH",
      severity: "medium",
    });
    expect(JSON.stringify(result)).not.toContain("student-1");
  });

  it("counts schools teaching out of the same list of schools, and needs five pupils for a subject result", async () => {
    mockSchoolFindMany.mockResolvedValue([{ id: "school-1", name: "Central High", district: "Monrovia", districtId: "d1", District: { id: "d1", name: "Monrovia" }, _count: { users: 10 } }]);
    const taught = (schoolId: string) => ({ id: schoolId, isDelivered: true, class: { schoolId }, content: { subject: "MATH", payload: {} } });
    mockScheduledWorkFindMany.mockResolvedValue([taught("school-1"), taught("load-test-school")]);
    const tried = (subject: string, pupils: number) => Array.from({ length: pupils }, (_, n) => ({ schoolId: "school-1", studentId: `p${n}`, subject, score: 0.8 }));
    mockAssessmentAttemptFindMany.mockResolvedValue([...tried("MATH", 5), ...tried("SCIENCE", 4)]);
    mockLearningEventFindMany.mockResolvedValue([]);
    mockStudentCount.mockResolvedValue(10);

    const { buildMoeDecisionIntelligence } = await import("@/lib/analytics/decisionSupport");
    const result = await buildMoeDecisionIntelligence(30);
    expect(result.readinessDeliverySummary).toMatchObject({ schools: 1, schoolsWithDeliveredLessons: 1 });
    expect(result.subjectResults).toEqual([{ subject: "MATH", averageQuizScorePct: 80, attempts: 5 }, { subject: "SCIENCE", averageQuizScorePct: null, attempts: 4 }]);
  });

  describe("an average for the Ministry needs five different pupils", () => {
    const school = (id: string, district = id) => ({ id, name: `School ${id}`, district, districtId: district, District: { id: district, name: `District ${district}` }, _count: { users: 40 } });
    const tried = (schoolId: string, pupils: string[], score: number) => pupils.map((studentId) => ({ schoolId, studentId, subject: "MATH", score }));
    const pupils = (school: string, many: number) => Array.from({ length: many }, (_, n) => `${school}-${n}`);
    const build = async (schools: object[], attempts: object[]) => {
      mockSchoolFindMany.mockResolvedValue(schools); mockAssessmentAttemptFindMany.mockResolvedValue(attempts); mockScheduledWorkFindMany.mockResolvedValue([]); mockLearningEventFindMany.mockResolvedValue([]); mockStudentCount.mockResolvedValue(0);
      return (await import("@/lib/analytics/decisionSupport")).buildMoeDecisionIntelligence(30);
    };

    it("hides four pupils, and one pupil who tried five times, and shows five", async () => {
      const result = await build([school("four"), school("one"), school("five")], [...tried("four", pupils("four", 4), 0.3), ...tried("one", Array(5).fill("same"), 0.2), ...tried("five", pupils("five", 5), 0.4)]);
      const seen = (rows: { averageQuizScorePct: number | null; tooFewPupils: boolean }[]) => rows.map((row) => [row.averageQuizScorePct, row.tooFewPupils]);
      expect(seen(result.schoolComparisons)).toEqual([[40, false], [null, true], [null, true]]); expect(seen(result.districtComparisons)).toEqual([[40, false], [null, true], [null, true]]);
      expect(result.subjectWeaknessHeatmap).toEqual([{ subject: "MATH", districtId: "five", districtName: "District five", averageQuizScorePct: 40, severity: "high" }]);
    });
    it("adds the pupils of a district's schools together, each pupil once", async () => {
      const both = [school("a", "d"), school("b", "d")];
      expect((await build(both, [...tried("a", pupils("a", 3), 0.6), ...tried("b", pupils("b", 2), 0.6)])).districtComparisons[0].averageQuizScorePct).toBe(60);
      expect((await build(both, [...tried("a", ["x", "y", "z"], 0.6), ...tried("b", ["x", "y"], 0.6)])).districtComparisons[0]).toMatchObject({ averageQuizScorePct: null, tooFewPupils: true });
    });
    it("orders only by what is shown", async () => {
      const result = await build([school("low"), school("high"), school("none")], [...tried("low", pupils("low", 1), 0.1), ...tried("high", pupils("high", 1), 0.99)]);
      expect(result.schoolComparisons.map((row) => row.schoolId)).toEqual(["low", "high", "none"]); expect(result.schoolComparisons[2].tooFewPupils).toBe(false);
    });
    it("gives no rate where nothing was planned and nobody is enrolled", async () => {
      const result = await build([{ ...school("new"), _count: { users: 0 } }], []);
      expect(result.schoolComparisons[0]).toMatchObject({ deliveryRatePct: null, activeRatePct: null }); expect(result.readinessDeliverySummary).toMatchObject({ deliveryRatePct: null, nationalActiveRatePct: null });
    });
  });
});
