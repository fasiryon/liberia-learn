// @vitest-environment jsdom
// Staff pages write "not known" in words and keep "finding it hard" apart from "not started or away".
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const db = vi.hoisted(() => ({ rows: {} as Record<string, any>, calls: [] as Array<[string, any]> }));
vi.mock("@/lib/db", () => ({ prisma: new Proxy({}, { get: (_t, model: string) => new Proxy({}, { get: (_m, operation: string) => async (args: any) => {
  db.calls.push([`${model}.${operation}`, args]);
  const held = db.rows[model]; if (held instanceof Error) throw held;
  return operation === "count" ? (held?.length ?? 0) : operation === "findUnique" ? held?.[0] ?? null : held ?? [];
} }) }) }));
vi.mock("next-auth", () => ({ getServerSession: async () => ({ user: { id: "a1", role: "ADMIN", schoolId: "s1", name: "Admin" } }) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/NotificationBell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/EventCalendar", () => ({ EventCalendar: () => null }));
import AdminPage from "@/app/admin/page";
import WeeklyReport from "@/app/teacher/weekly-report/page";

const cls = { id: "c1", name: "Grade 7", subject: "MATH", Teacher: { name: "Mary Pewee" }, teacherAssignments: [], _count: { scheduledWork: 0 }, enrollments: [{ studentId: "p1", Student: { id: "p1", currentGrade: 7, user: { name: "Pupil One" } } }], scheduledWork: [] };
beforeEach(() => { db.calls = []; db.rows = { class: [cls], school: [{ name: "Demo School", onboardingStep: 5 }] }; });
const admin = async () => { const box = document.createElement("div"); box.innerHTML = renderToStaticMarkup(await AdminPage()); return box.textContent!.replace(/\s+/g, " "); };

describe("the administrator page", () => {
  it("writes no data in words, never as 0%", async () => {
    const text = await admin();
    expect(text).toContain("Pupils hereNot taken yet"); expect(text).toContain("Attendance was not taken."); expect(text).not.toContain("0%");
    expect(text).toContain("Not enough work yet. No pupil has been assessed."); expect(text).not.toContain("Great work");
  });
  it("asks only for pupils who were really assessed", async () => {
    await admin();
    const asked = db.calls.filter(([name]) => name === "studentMasteryProfile.findMany");
    expect(asked).toHaveLength(1); for (const [, args] of asked) expect(args.where.lastAssessedAt).toEqual({ not: null });
  });
  it("still shows a real 0", async () => {
    db.rows.attendance = [{ studentId: "p1", classId: "c1", status: "ABSENT", date: new Date(new Date().toISOString().slice(0, 10)), _count: { _all: 1 } }];
    expect(await admin()).toContain("Pupils here0of 1 marked so far");
  });
  it("says so when the numbers could not be loaded", async () => {
    db.rows.studentMasteryProfile = new Error("down"); db.rows.user = new Error("down"); const text = await admin();
    expect(text).toContain("This list could not be loaded."); expect(text).toContain("TeachersNot known");
  });
});

describe("the weekly report page", () => {
  let host: HTMLDivElement, root: Root;
  beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  it("shows unknown numbers as words and the two groups apart", async () => {
    const row = { classId: "c1", className: "Grade 7", overview: "Overview.", assignmentsSummary: "No assignment was due this week.", weakTopicsSummary: "", topStudentsSummary: "", findingItHardSummary: "Not enough work yet.", notStartedOrAwaySummary: "No work yet: Pupil One.", recommendedActionsSummary: "", lessonCount: 0, lessonCompletionRate: null, assignmentSubmissionRate: null, averageQuizScore: null, weakestLessonTitle: null, absencesThisWeek: null, enrolledStudentCount: 1, weakTopics: [], recommendedNextWeekActions: [] };
    vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ weekStart: "2026-12-21", weekEnd: "2026-12-27", generatedAt: "2026-12-24", classes: [row], totalLessons: 0, totalAbsences: null, overallCompletionRate: null, savedLessonPlans: [] }) }));
    host = document.body.appendChild(document.createElement("div")); root = createRoot(host);
    await act(async () => root.render(<WeeklyReport />)); await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    const text = host.textContent!;
    for (const words of ["None due yet", "Not taken", "No lesson due yet", "No assignment due", "Attendance not taken", "Finding it hard", "Not started or away"]) expect(text).toContain(words);
    expect(text).not.toContain("%"); expect(text).not.toContain("null");
  });
});
