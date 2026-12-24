// A number on a staff page is either true or written as unknown. Never 0 for "we do not know".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ rows: {} as Record<string, any[]>, calls: [] as Array<[string, any]>, created: [] as any[] }));
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: (_t, model: string) => new Proxy({}, { get: (_m, operation: string) => async (args: any) => {
  db.calls.push([`${model}.${operation}`, args]);
  if (operation === "createMany") { db.created.push(...args.data); return { count: args.data.length }; }
  if (operation === "count") return (db.rows[model] ?? []).length;
  if (operation === "findUnique") return (db.rows[model] ?? [])[0] ?? null;
  return db.rows[model] ?? [];
} }) }) }));
const actor = vi.hoisted(() => ({ id: "t1", role: "TEACHER", schoolId: "s1", name: "Mary Pewee" }));
vi.mock("@/lib/auth", () => ({ requireRole: async () => actor }));
vi.mock("@/lib/serverFlags", () => ({ isAdaptiveEngineEnabled: () => false }));
vi.mock("@/lib/student/adaptiveRecommendations", () => ({ buildClassIntelligence: async () => null }));
import { buildTeacherClassPerformance } from "@/lib/reporting/teacherClassPerformance";
import { buildTeacherWeeklyReport } from "@/lib/reporting/teacherWeeklyReport";
import { generateTeacherAlerts } from "@/lib/intelligence/teacherAlerts";
import { GET as dashboard } from "@/app/api/teacher/dashboard/route";

const NOW = new Date("2026-12-23T10:00:00Z"); // Wednesday
const day = (offset: number) => new Date(Date.UTC(2026, 11, 23 + offset));
const lesson = (id: string, contentId: string, offset = 0, extra = {}) => ({ id, classId: "c1", contentId, scheduledDate: day(offset), periodNumber: 1, startTime: "08:00", status: "confirmed", createdAt: day(-9), content: { contentId, payload: { title: contentId } }, class: { id: "c1", name: "Grade 7", teacherId: "t1", Teacher: { name: "Mary Pewee" } }, isDelivered: false, ...extra });
const pupil = (id: string) => ({ classId: "c1", studentId: id, Student: { id, user: { id: `u-${id}`, name: `Pupil ${id}`, email: `${id}@x` } } });
const quiz = (studentId: string, score: number, daysAgo = 1) => ({ classId: "c1", studentId, score, attemptedAt: day(-daysAgo), metadata: { contentId: "L1" } });
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  db.calls = []; db.created = [];
  db.rows = { class: [{ id: "c1", name: "Grade 7", subject: "MATH", gradeLevel: 7, _count: { enrollments: 2 } }], enrollment: [pupil("a"), pupil("b")], school: [{ code: "X", name: "Demo School" }] };
});
afterEach(() => vi.useRealTimers());
const report = async () => (await buildTeacherClassPerformance("t1", "s1"))[0];
const week = () => buildTeacherWeeklyReport("t1", "s1", NOW);

describe("the class report", () => {
  it("does not call a pupil who never started someone who finds it hard", async () => {
    const row = await report();
    expect(row.findingItHard).toEqual([]);
    expect(row.notStartedOrAway.map((p) => [p.name, p.daysSinceActivity])).toEqual([["Pupil a", null], ["Pupil b", null]]);
    expect(row.lessonCompletionRate).toBeNull(); expect(row.averageQuizScore).toBeNull();
    expect(row.intelligence!.interventionSuggestions.map((s) => s.type)).toEqual(["student_check_in"]);
  });
  it("names a pupil as finding it hard from a real quiz result, even when they are active", async () => {
    db.rows.assessmentAttempt = [quiz("a", 0.4), quiz("b", 0.9, 8)];
    const row = await report();
    expect(row.findingItHard.map((p) => p.name)).toEqual(["Pupil a"]);
    expect(row.notStartedOrAway.map((p) => [p.name, p.daysSinceActivity])).toEqual([["Pupil b", 8]]);
  });
  it("counts copies in one period as one lesson, and leaves out lessons still to come", async () => {
    db.rows.scheduledWork = [lesson("w1", "L1"), lesson("w2", "L2"), lesson("w3", "L1", 1), lesson("w4", "L4", 0, { periodNumber: 2, status: "dismissed" })];
    db.rows.studentProgress = [{ studentId: "u-a", scheduledWorkId: "w1", startedAt: NOW, completedAt: NOW }, { studentId: "u-a", scheduledWorkId: "w2", startedAt: NOW, completedAt: NOW }];
    const row = await report();
    expect(row.lessonCount).toBe(1); expect(row.lessonCompletionRate).toBe(50);
  });
});

describe("the weekly report", () => {
  it("says what it does not know instead of 0", async () => {
    const result = await week(), [row] = result.classes;
    expect([result.overallCompletionRate, result.totalAbsences, row.lessonCompletionRate, row.assignmentSubmissionRate, row.absencesThisWeek]).toEqual([null, null, null, null, null]);
    expect(row.overview).toBe("Grade 7 has 0 scheduled lessons this week. No lesson has been due yet. No attendance was taken.");
    expect(row.findingItHardSummary).toContain("Not enough work yet"); expect(row.studentsFindingItHard).toEqual([]);
    expect(row.assignmentsSummary).toBe("No assignment was due this week.");
    expect(row.studentsNotStartedOrAway).toHaveLength(2);
  });
  it("does not count 202 copies as 202 lessons", async () => {
    db.rows.scheduledWork = Array.from({ length: 202 }, (_, i) => lesson(`w${i}`, `L${i}`, (i % 5) - 2));
    expect((await week()).totalLessons).toBe(5);
  });
  it("judges completion only on lessons already reached", async () => {
    db.rows.scheduledWork = [lesson("w1", "L1", -1), lesson("w2", "L2", 2)];
    db.rows.studentProgress = [{ studentId: "u-a", scheduledWorkId: "w1", completedAt: NOW }, { studentId: "u-b", scheduledWorkId: "w1", completedAt: NOW }];
    expect((await week()).overallCompletionRate).toBe(100);
  });
  it("counts absences from the register and from lessons, once per pupil and day", async () => {
    db.rows.attendance = [{ classId: "c1", studentId: "a", date: day(0), status: "PRESENT" }];
    expect((await week()).totalAbsences).toBe(0);
    const mark = (studentId: string, offset: number, status: string) => ({ studentId, status, Meeting: { classId: "c1", startsAt: day(offset) } });
    db.rows.attendanceRecord = [mark("a", 0, "ABSENT"), mark("b", 0, "ABSENT"), mark("b", 0, "ABSENT"), mark("b", -1, "ABSENT")];
    expect((await week()).totalAbsences).toBe(2);
  });
  it("measures hand-ins against the assignments that were due", async () => {
    db.rows.assignment = [{ classId: "c1", submissions: [{ studentId: "a" }] }, { classId: "c1", submissions: [] }];
    expect((await week()).classes[0].assignmentSubmissionRate).toBe(25);
  });
});

describe("the teacher dashboard", () => {
  const load = async () => (await dashboard()).json();
  it("counts one lesson per period and names the teacher, not the school", async () => {
    db.rows.scheduledWork = Array.from({ length: 46 }, (_, i) => lesson(`w${i}`, `L${i}`, 0, { periodNumber: (i % 6) + 1 }));
    const body = await load();
    expect(body.scheduledToday).toBe(6); expect(body.todayLessons).toHaveLength(6);
    expect(body.teacherName).toBe("Mary Pewee"); expect(body.schoolName).toBe("Demo School");
  });
  it("says how many pupils are marked today, and that it does not know when that fails", async () => {
    db.rows.attendance = [{ classId: "c1", _count: { _all: 12 } }];
    expect((await load()).attendanceMarkedToday).toEqual({ c1: 12 });
    expect(db.calls.find(([name]) => name === "attendance.groupBy")![1].where).toEqual({ schoolId: "s1", classId: { in: ["c1"] }, date: day(0) });
    db.rows.attendance = { map: () => { throw new Error("down"); } } as any;
    expect((await load()).attendanceMarkedToday).toBeNull();
  });
  it("counts a lesson as taught only when the teacher marked it, once per period", async () => {
    db.rows.scheduledWork = [lesson("w1", "L1", -1, { isDelivered: true }), lesson("w2", "L1", -1, { isDelivered: true }), lesson("w3", "L2"), lesson("w4", "L3", 1, { isDelivered: true })];
    const row = await report();
    expect([row.lessonsTaught, row.lessonCount]).toEqual([1, 2]);
  });
  it("has no completion number when no lesson is due", async () => { expect((await load()).completionRateToday).toBeNull(); });
  it("never invents a drop in the class average", async () => {
    db.rows.assessmentAttempt = [quiz("a", 0.4)];
    await load();
    expect(db.created.filter((alert) => alert.alertType === "CLASS_AVERAGE_DROPPED")).toEqual([]);
  });
});
it("an alert says that a pupil has not started, not that they were away 999 days", async () => {
  await generateTeacherAlerts("t1", "s1", { atRiskStudents: [{ studentId: "a", name: "Pupil a", daysSinceActivity: null }], interventionRecommendations: [], weakLessons: [] });
  expect(db.created.map((alert) => alert.reason)).toEqual(["Pupil a has not started any lesson yet."]);
});
