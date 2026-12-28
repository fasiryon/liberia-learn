import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextActionDisplay } from "@/lib/learner-experience/todayPresentation";

const mockRequireRole = vi.hoisted(() => vi.fn());
const mockStudentFindUnique = vi.hoisted(() => vi.fn());
const mockScheduledWorkFindMany = vi.hoisted(() => vi.fn());
const mockAssignmentFindMany = vi.hoisted(() => vi.fn());
const mockBuildLearningIntelligence = vi.hoisted(() => vi.fn());
const mockGetAdaptiveRecommendations = vi.hoisted(() => vi.fn());
const mockGenerateStudentActions = vi.hoisted(() => vi.fn());
const mockGetActiveStudentAction = vi.hoisted(() => vi.fn());
const mockGetTimetableForStudent = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  requireRole: mockRequireRole,
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    student: { findUnique: mockStudentFindUnique },
    scheduledWork: { findMany: mockScheduledWorkFindMany },
    assignment: { findMany: mockAssignmentFindMany },
    // Current teacher authority: Today re-reads teacher identity per response.
    user: { findMany: async ({ where }: any) => [{ id: "teacher-mary", schoolId: "school-1", name: "Mary Pewee" }].filter((t) => where.id.in.includes(t.id) && t.schoolId === where.schoolId) },
  },
}));

vi.mock("@/lib/student/learningIntelligence", () => ({
  buildStudentLearningIntelligence: mockBuildLearningIntelligence,
}));

vi.mock("@/lib/student/adaptiveRecommendations", () => ({
  getAdaptiveRecommendations: mockGetAdaptiveRecommendations,
}));

vi.mock("@/lib/intelligence/actionEngine", () => ({
  generateStudentActions: mockGenerateStudentActions,
  getActiveStudentAction: mockGetActiveStudentAction,
}));

vi.mock("@/lib/timetable/timetableService", () => ({
  getTimetableForStudent: mockGetTimetableForStudent,
}));

function scheduledWork(overrides: Record<string, unknown> = {}) {
  const now = new Date();
  return {
    id: "sw-1",
    classId: "class-1",
    scheduledDate: now,
    periodNumber: 1,
    startTime: "09:00",
    endTime: "09:45",
    content: {
      contentId: "content-1",
      grade: 7,
      subject: "MATH",
      contentType: "lesson",
      payload: { title: "Ratios in Market Prices", durationMins: 45 },
    },
    progress: [{ startedAt: null, completedAt: null }],
    ...overrides,
  };
}

function defaultAdaptive() {
  return {
    recommendation: null,
    masteryAlerts: [],
    contentGap: false,
    pacingSignal: "on_track" as const,
    weakTopicSequence: [],
  };
}

describe("student today layered school day", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireRole.mockResolvedValue({ id: "student-user-1", role: "STUDENT", schoolId: "school-1" });
    mockStudentFindUnique.mockResolvedValue({
      id: "student-1",
      deletedAt: null, user: { schoolId: "school-1" }, academicEnrollments: [], // enrollment authority shape
    enrollments: [{ Class: { id: "class-1", name: "Class", subject: "MATH", gradeLevel: 7, schoolId: "school-1", Teacher: null, School: { name: "School" } } }],
    });
    mockBuildLearningIntelligence.mockResolvedValue({
      generatedAt: "2026-04-23T00:00:00.000Z",
      masteryBySubject: [],
      weaknesses: [{ label: "Ratios", severity: "high" }],
      recommendedNextActions: [
        {
          type: "review_weak_lesson",
          label: "Review Ratios",
          reason: "Recent quiz signals show ratio weakness.",
          href: "/student/lesson/math-g7-ratios",
          priority: 80,
        },
      ],
    });
    mockGetAdaptiveRecommendations.mockResolvedValue(defaultAdaptive());
    mockGenerateStudentActions.mockResolvedValue(null);
    mockGetActiveStudentAction.mockResolvedValue(null);
    mockAssignmentFindMany.mockResolvedValue([]);
    mockGetTimetableForStudent.mockResolvedValue(null);
  });

  it("renders timetable as the primary school day with time ranges", async () => {
    mockScheduledWorkFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mockGetTimetableForStudent.mockResolvedValue({
      configured: true,
      date: "2026-05-04",
      dayName: "Monday",
      periods: [
        {
          id: "tt-1",
          classId: "class-1",
          periodLabel: "Period 1",
          subject: "MATH",
          startTime: "09:00",
          endTime: "09:45",
          teacherId: "teacher-mary",
          teacherName: "Mary Pewee",
          assignment: null,
        },
      ],
    });

    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();

    expect(body.schoolDay.mode).toBe("timetable");
    expect(body.schoolDay.items[0]).toMatchObject({
      timeRange: "09:00-09:45",
      periodLabel: "Period 1",
      subject: "MATH",
      teacherName: "Mary Pewee",
    });
  });

  it("attaches scheduledWork to the matching timetable period", async () => {
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([scheduledWork()])
      .mockResolvedValueOnce([]);
    mockGetTimetableForStudent.mockResolvedValue({
      configured: true,
      date: "2026-05-04",
      dayName: "Monday",
      periods: [
        {
          id: "tt-1",
          classId: "class-1",
          periodLabel: "Period 1",
          subject: "MATH",
          startTime: "09:00",
          endTime: "09:45",
          teacherId: "teacher-mary",
          teacherName: "Mary Pewee",
          assignment: null,
        },
      ],
    });

    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();

    expect(body.schoolDay.items[0]).toMatchObject({
      scheduledWorkId: "sw-1",
      title: "Ratios in Market Prices",
    });
    expect(body.todayFocus.primaryHref).toBe("/student/lessons/content-1");
  });

  const slot = (id: string, periodLabel: string, subject: string, startTime: string | null, endTime: string | null) => ({ id, classId: "class-1", periodLabel, subject, startTime, endTime, teacherId: "teacher-mary", teacherName: "Mary Pewee", assignment: null });
  const dayOf = (...periods: ReturnType<typeof slot>[]) => mockGetTimetableForStudent.mockResolvedValue({ configured: true, date: "2026-05-04", dayName: "Monday", periods });

  it("passes over a break and a period without a lesson when it names the next lesson", async () => {
    mockScheduledWorkFindMany.mockResolvedValueOnce([scheduledWork({ startTime: null, endTime: null })]).mockResolvedValueOnce([]);
    dayOf(slot("a", "Morning Assembly", "ENGLISH", null, null), slot("b", "Period 1", "ENGLISH", null, null), slot("c", "Period 2", "MATH", null, null));
    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();
    expect(body.todayFocus).toMatchObject({ primaryHref: "/student/lessons/content-1", currentOrNext: "Ratios in Market Prices" });
  });

  it("never names a finished lesson as the next one", async () => {
    mockBuildLearningIntelligence.mockResolvedValue({ generatedAt: "2026-04-23T00:00:00.000Z", masteryBySubject: [], weaknesses: [], recommendedNextActions: [] });
    mockScheduledWorkFindMany.mockResolvedValueOnce([scheduledWork({ progress: [{ startedAt: new Date(), completedAt: new Date() }] })]).mockResolvedValueOnce([]);
    dayOf(slot("a", "Period 1", "MATH", "09:00", "09:45"), slot("b", "Period 2", "ENGLISH", "10:00", "10:45"));
    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();
    expect(body).toMatchObject({ completedCount: 1, currentItemId: null, nextItemId: null });
    expect(body.todayFocus.currentOrNext).not.toBe("Ratios in Market Prices");
    expect(nextActionDisplay({ state: "ready", data: { available: false } }, { state: "ready", data: body })).toMatchObject({ state: "empty", message: expect.stringContaining("You finished the lessons set for today") });
  });

  it("does not crash when a timetable period is missing teacher details", async () => {
    mockScheduledWorkFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    mockGetTimetableForStudent.mockResolvedValue({
      configured: true,
      date: "2026-05-04",
      dayName: "Monday",
      periods: [
        {
          id: "tt-1",
          classId: "class-1",
          periodLabel: "Period 1",
          subject: "math",
          startTime: "09:00",
          endTime: "09:45",
          teacherName: undefined,
          assignment: null,
        },
      ],
    });

    const { GET } = await import("@/app/api/student/today/route");
    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.schoolDay.items[0]).toMatchObject({
      subject: "MATH",
      teacherName: null,
      title: null,
    });
  });

  it("does not crash when scheduledWork has no attached lesson content", async () => {
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([scheduledWork({ content: null })])
      .mockResolvedValueOnce([]);

    const { GET } = await import("@/app/api/student/today/route");
    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.schoolDay.mode).toBe("learning_plan");
    expect(body.schoolDay.items[0]).toMatchObject({
      title: "GENERAL Lesson",
      subject: "GENERAL",
      primaryAction: { href: "/student/lessons/sw-1" },
    });
  });

  it("puts old incomplete work under Catch Up instead of the main school day", async () => {
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([scheduledWork({ id: "old-sw", progress: [{ startedAt: null, completedAt: null }] })]);

    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();

    expect(body.schoolDay.items).toHaveLength(0);
    expect(body.catchUpItems).toHaveLength(1);
    expect(body.catchUpItems[0].id).toBe("old-sw");
  });

  const day = (...labels: Array<[string, string, string, string]>) => ({ configured: true, date: "2026-05-04", dayName: "Monday",
    periods: labels.map(([periodLabel, subject, startTime, endTime], i) => ({ id: `tt-${i + 1}`, classId: "class-1", periodLabel, subject, startTime, endTime, teacherId: null, teacherName: null, assignment: null })) });

  it("sends the same lesson of one period once, keeping the copy the pupil finished", async () => {
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([scheduledWork({ id: "copy-1" }), scheduledWork({ id: "copy-2", progress: [{ startedAt: new Date(), completedAt: new Date() }] }), scheduledWork({ id: "copy-3" })])
      .mockResolvedValueOnce([]);
    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();
    expect(body.items.map((item: any) => [item.id, item.status])).toEqual([["copy-2", "completed"]]);
  });

  it("catch up names each lesson once and leaves out what is on today or already finished", async () => {
    const other = { contentId: "content-2", grade: 7, subject: "MATH", contentType: "LESSON", payload: { title: "Decimals" } };
    const done = { ...other, contentId: "content-3" };
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([scheduledWork()])
      .mockResolvedValueOnce([scheduledWork({ id: "again" }), scheduledWork({ id: "d1", content: other }), scheduledWork({ id: "d2", content: other }),
        scheduledWork({ id: "f1", content: done }), scheduledWork({ id: "f2", content: done, progress: [{ startedAt: new Date(), completedAt: new Date() }] })]);
    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();
    expect(body.catchUpItems.map((item: any) => item.id)).toEqual(["d1"]);
  });

  it("a lesson with its own period never fills a break or another period of the same subject", async () => {
    const at = (id: string, contentId: string, periodNumber: number | null) => scheduledWork({ id, periodNumber, startTime: null, endTime: null, content: { contentId, grade: 7, subject: "MATH", contentType: "LESSON", payload: { title: contentId } } });
    mockScheduledWorkFindMany.mockResolvedValueOnce([at("a", "one", 1), at("b", "two", 1), at("c", "loose", null)]).mockResolvedValueOnce([]);
    mockGetTimetableForStudent.mockResolvedValue(day(["Period 1 - MATH", "MATH", "08:00", "08:45"], ["Break 1", "MATH", "08:45", "09:00"], ["Period 2 - MATH", "MATH", "09:00", "09:45"], ["Period 3 - MATH", "MATH", "09:45", "10:30"]));
    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();
    expect(body.schoolDay.items.map((item: any) => item.scheduledWorkId)).toEqual(["a", null, "c", null]);
  });

  it("uses learning plan fallback when no timetable exists but scheduledWork does", async () => {
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([scheduledWork()])
      .mockResolvedValueOnce([]);

    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();

    expect(body.schoolDay.mode).toBe("learning_plan");
    expect(body.schoolDay.note).toContain("not configured a full timetable");
    expect(body.schoolDay.items[0].source).toBe("scheduled_work");
  });

  it("renders scheduledWork fallback when timetable exists but has no periods", async () => {
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([scheduledWork()])
      .mockResolvedValueOnce([]);
    mockGetTimetableForStudent.mockResolvedValue({
      configured: false,
      date: "2026-05-04",
      dayName: "Monday",
      periods: [],
    });

    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();

    expect(body.schoolDay.mode).toBe("learning_plan");
    expect(body.schoolDay.items).toHaveLength(1);
    expect(body.schoolDay.items[0].title).toBe("Ratios in Market Prices");
  });

  it("returns setup-needed state when there is no timetable or scheduled work", async () => {
    mockScheduledWorkFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();

    expect(body.schoolDay.mode).toBe("setup_needed");
    expect(body.schoolDay.note).toBe("No school day schedule has been configured yet.");
  });

  it("keeps legacy adaptive signals out of the school-day authority", async () => {
    mockScheduledWorkFindMany
      .mockResolvedValueOnce([scheduledWork()])
      .mockResolvedValueOnce([]);

    const { GET } = await import("@/app/api/student/today/route");
    const body = await (await GET()).json();

    expect(body.todayFocus.primaryHref).toBe("/student/lessons/content-1");
    expect(body.adaptivePlan.orderedActions.every((action: any) => action.source !== "learning_intelligence")).toBe(true);
    expect(body.recommendation).toBeNull();
  });
});
