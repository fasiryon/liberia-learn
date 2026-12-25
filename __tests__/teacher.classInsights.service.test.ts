import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRoutedCompletion = vi.hoisted(() => vi.fn());

vi.mock("@/lib/ai/router", () => ({ routedCompletion: mockRoutedCompletion }));

import { getTeacherClassInsightsResponse } from "@/lib/ai/teacher/classInsights";

import type { TeacherClassPerformance } from "@/lib/reporting/teacherClassPerformance";

const SAMPLE_CLASS = {
  classId: "class-1",
  className: "JSS 1A",
  subject: "MATH",
  studentCount: 32,
  lessonCount: 6,
  lessonsTaught: 0,
  lessonCompletionRate: 78,
  averageQuizScore: 64,
  lessonQuizPerformance: [
    {
      lessonKey: "lesson-1",
      lessonTitle: "Fractions",
      averageQuizScore: 42,
      attemptCount: 18,
    },
  ],
  strugglingLesson: {
    lessonKey: "lesson-1",
    lessonTitle: "Fractions",
    averageQuizScore: 42,
    attemptCount: 18,
  },
  topStudents: [],
  bottomStudents: [],
  findingItHard: [],
  notStartedOrAway: [],
} satisfies TeacherClassPerformance;

describe("teacher class insights service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns validated class insights", async () => {
    mockRoutedCompletion.mockResolvedValue({
      content: JSON.stringify({
        recommendations: [
          "Reteach fraction equivalence with one worked example and a quick oral check.",
          "Keep mixed-ability pairs for guided practice before independent work.",
          "Use one exit question before homework so you catch errors early.",
        ],
        strugglingLesson: "Fractions",
        reteachApproach:
          "Model one fraction problem on the board, then ask the class to explain each step before moving on.",
      }),
      tier: "smart",
      model: "gpt-5",
      inputTokens: 120,
      outputTokens: 90,
      estimatedCostUSD: 0.01,
    });

    const result = await getTeacherClassInsightsResponse(SAMPLE_CLASS);

    expect(result.hadFallback).toBe(false);
    expect(result.recommendations).toHaveLength(3);
    expect(result.strugglingLesson).toBe("Fractions");
  });

  it("falls back when the response is invalid", async () => {
    mockRoutedCompletion.mockResolvedValue({
      content: "not-json",
      tier: "smart",
      model: "gpt-5",
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUSD: 0,
    });

    const result = await getTeacherClassInsightsResponse(SAMPLE_CLASS);

    expect(result.hadFallback).toBe(true);
    expect(result.recommendations).toHaveLength(3);
  });

  describe("pupils in the request", () => {
    const pupil = (n: number, name: string) => ({ studentId: `st-secret-${n}`, userId: `u-secret-${n}`, name, averageQuizScore: 40 + n, attemptCount: 2, profileHref: `/teacher/students/st-secret-${n}` });
    const rows = [pupil(1, "Finda Pewu"), pupil(2, "Finda Pewu Karmo"), pupil(3, "boima@example.org")];
    const CLASS = {
      ...SAMPLE_CLASS, topStudents: [rows[2]], bottomStudents: rows, findingItHard: rows.slice(0, 2),
      notStartedOrAway: [{ studentId: "st-secret-4", userId: "u-secret-4", name: "Kumba Saye", classId: "class-1", className: "JSS 1A", lastActivityAt: "2026-12-01T09:08:07.000Z", daysSinceActivity: 22, profileHref: "/teacher/students/st-secret-4" }],
      intelligence: { strugglingStudents: rows, topPerformers: [], lowPerformingLessons: [], interventionSuggestions: [{ type: "student_check_in" as const, label: "Talk to Kumba Saye", reason: "Finda Pewu Karmo and Finda Pewu are below 65%.", priority: "high" as const }] },
      addedLater: "Finda Pewu",
    };
    const answer = (recommendations: string[], reteachApproach = "Pair Student 2 with a friend.") => mockRoutedCompletion.mockResolvedValue({ content: JSON.stringify({ recommendations, strugglingLesson: "Fractions", reteachApproach }), inputTokens: 1, outputTokens: 1, estimatedCostUSD: 0 });

    it("carry a label only: no name, email, id, link or date", async () => {
      answer(["a", "b", "c"]);
      await getTeacherClassInsightsResponse(CLASS, { route: "r", classId: "class-1" });
      const sent = JSON.stringify(mockRoutedCompletion.mock.calls[0]);
      for (const secret of ["Finda", "Pewu", "Karmo", "Kumba", "Saye", "boima", "secret", "/teacher/students", "09:08"]) expect(sent).not.toContain(secret);
      const { suggestions, findingItHard, notStartedOrAway } = JSON.parse(mockRoutedCompletion.mock.calls[0][0].messages[1].content.split("JSON:\n")[1]);
      expect(suggestions[0]).toMatchObject({ label: "Talk to Student 4", reason: "Student 3 and Student 2 are below 65%." });
      expect(findingItHard.map((row: { student: string }) => row.student)).toEqual(["Student 2", "Student 3"]);
      expect(notStartedOrAway).toEqual([{ student: "Student 4", daysSinceActivity: 22 }]);
    });
    it("have their names put back for the teacher", async () => {
      answer(["Sit with Student 2 and Student 3.", "Call student 4's family.", "Student 99 is not in this class."]);
      const result = await getTeacherClassInsightsResponse(CLASS);
      expect(result.recommendations).toEqual(["Sit with Finda Pewu and Finda Pewu Karmo.", "Call Kumba Saye's family.", "Student 99 is not in this class."]);
      expect(result.reteachApproach).toBe("Pair Finda Pewu with a friend.");
    });
  });
});
