/**
 * Homework marks on report cards and progress reports.
 * Marked homework is shown as homework, inside the term. It is never an exam score, and a subject with no marked
 * assignments has no average and no letter: missing marks are never 0% or F.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({ session: null as any, pdf: null as any }));
const db = vi.hoisted(() => ({
  term: { findUniqueOrThrow: vi.fn(), findUnique: vi.fn() },
  reportCard: { findUnique: vi.fn(), upsert: vi.fn() },
  student: { findUniqueOrThrow: vi.fn(), findUnique: vi.fn() },
  school: { findUnique: vi.fn() },
  assignmentSubmission: { findMany: vi.fn() },
  homeworkSubmission: { findMany: vi.fn() },
  class: { findFirst: vi.fn() },
  grade: { findMany: vi.fn() },
  attendance: { findMany: vi.fn() },
  studentProgress: { findMany: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("next-auth", () => ({ getServerSession: async () => h.session }));
vi.mock("@react-pdf/renderer", async (original) => ({
  ...(await original<object>()),
  renderToBuffer: async (element: any) => { h.pdf = element.props.data; return Buffer.from("pdf"); },
}));

import { generateReportCard } from "@/lib/reportCards/generateReportCard";
import { GET } from "@/app/api/reports/progress/[studentId]/route";

const START = new Date("2026-01-05T00:00:00.000Z");
const END = new Date("2026-04-30T00:00:00.000Z");
type Row = { teacherScore: number | null; aiScore?: number; submittedAt: Date; Homework: { dueAt: Date | null; Class: { subject: string; schoolId: string } } };
const work = (teacherScore: number | null, dueAt: string | null, over: Partial<Row> = {}, subject = "MATH", schoolId = "school-1"): Row =>
  ({ teacherScore, submittedAt: new Date("2026-02-01T10:00:00Z"), Homework: { dueAt: dueAt ? new Date(dueAt) : null, Class: { subject, schoolId } }, ...over });
let rows: Row[] = [];
const inside = (d: Date | null, r: any) => d !== null && (!r.gte || d >= r.gte) && (!r.lt || d < r.lt) && (!r.lte || d <= r.lte);
const assignment = (score: number, over = {}) => ({
  score, gradedAt: new Date("2026-02-01"), turnedInAt: null, gradedBy: "t-1", teacherApproved: false, autoReleasedAt: null, aiGrade: null,
  Assignment: { points: 100, Class: { subject: "MATH" } }, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
  h.pdf = null;
  h.session = { user: { id: "u-1", role: "STUDENT" } };
  const term = { id: "term-1", name: "Term 1", startDate: START, endDate: END, academicYear: { schoolId: "school-1", yearLabel: "2026" } };
  db.term.findUniqueOrThrow.mockResolvedValue(term);
  db.term.findUnique.mockResolvedValue(term);
  db.reportCard.findUnique.mockResolvedValue(null);
  db.reportCard.upsert.mockImplementation(async ({ create }: any) => ({ id: "rc-1", ...create }));
  const student = { id: "stu-1", userId: "u-1", currentGrade: 7, user: { id: "u-1", name: "Fatu", schoolId: "school-1" }, guardians: [] };
  db.student.findUniqueOrThrow.mockResolvedValue(student);
  db.student.findUnique.mockResolvedValue(student);
  db.school.findUnique.mockResolvedValue({ name: "Synthetic School" });
  db.assignmentSubmission.findMany.mockResolvedValue([]);
  db.class.findFirst.mockResolvedValue({ subject: "MATH" });
  db.attendance.findMany.mockResolvedValue([]);
  db.studentProgress.findMany.mockResolvedValue([]);
  // What homework marking writes today: the class homework average.
  db.grade.findMany.mockResolvedValue([{ percent: 72, Class: { subject: "MATH" } }]);
  // The database applies the filter; this stand-in applies the same one, so a missing filter shows.
  db.homeworkSubmission.findMany.mockImplementation(async ({ where }: any) => rows.filter((r) =>
    (where.teacherScore?.not !== null || r.teacherScore !== null) &&
    (!where.Homework?.Class?.schoolId || r.Homework.Class.schoolId === where.Homework.Class.schoolId) &&
    (!where.OR || where.OR.some((o: any) => o.Homework?.dueAt === null
      ? r.Homework.dueAt === null && inside(r.submittedAt, o.submittedAt)
      : inside(r.Homework.dueAt, o.Homework.dueAt)))));
});

const reportCard = async () => {
  await generateReportCard("stu-1", "term-1", "class-1", "admin-1");
  return db.reportCard.upsert.mock.calls[0][0].create.subjectGrades as any[];
};
const progress = async () => {
  const res = await GET(new NextRequest("http://localhost/api/reports/progress/stu-1?termId=term-1"), { params: { studentId: "stu-1" } });
  expect(res.status).toBe(200);
  return h.pdf;
};

describe.each([["report card", reportCard], ["progress report", async () => (await progress()).subjects]] as const)("%s", (_name, read) => {
  it("shows marked homework as homework and never as an exam", async () => {
    rows = [work(60, "2026-02-10T23:59:59Z"), work(80, "2026-02-17T23:59:59Z")];
    const [math] = await read();
    expect(math).toMatchObject({ subject: "MATH", homeworkAverage: 70, homeworkCount: 2 });
    expect(math.examScore ?? null).toBeNull();
  });

  it("counts only this term, with the last day in and the day after out", async () => {
    rows = [work(90, "2026-01-04T23:59:59Z"), work(50, "2026-01-05T23:59:59Z"), work(70, "2026-04-30T23:59:59Z"), work(10, "2026-05-01T23:59:59Z")];
    expect((await read())[0]).toMatchObject({ homeworkAverage: 60, homeworkCount: 2 });
  });

  it("uses the day it was handed in when there is no due date", async () => {
    rows = [work(40, null), work(99, null, { submittedAt: new Date("2025-12-01T00:00:00Z") })];
    expect((await read())[0]).toMatchObject({ homeworkAverage: 40, homeworkCount: 1 });
  });

  it("counts a teacher's zero, and leaves out work with only an AI score or from another school", async () => {
    rows = [work(0, "2026-02-10T23:59:59Z"), work(null, "2026-02-10T23:59:59Z", { aiScore: 95 }), work(100, "2026-02-10T23:59:59Z", {}, "MATH", "school-2")];
    expect((await read())[0]).toMatchObject({ homeworkAverage: 0, homeworkCount: 1 });
  });

  it("does not mix homework into the assignment average", async () => {
    db.assignmentSubmission.findMany.mockResolvedValue([assignment(90)]);
    rows = [work(50, "2026-02-10T23:59:59Z")];
    const [math] = await read();
    expect(math.average ?? math.assignmentsAvg).toBe(90);
    expect(math.homeworkAverage).toBe(50);
  });

  it("averages each mark over what its work was worth, and leaves out one that cannot be right", async () => {
    const worth = (points: number) => ({ Assignment: { points, Class: { subject: "MATH" } } });
    db.assignmentSubmission.findMany.mockResolvedValue([assignment(18, worth(20)), assignment(5, worth(10)), assignment(85, worth(20))]);
    const [math] = await read();
    expect(math.average ?? math.assignmentsAvg).toBe(70);
  });

  it("gives a subject that has only homework its own row", async () => {
    db.assignmentSubmission.findMany.mockResolvedValue([assignment(90)]);
    rows = [work(50, "2026-02-10T23:59:59Z", {}, "SCIENCE")];
    const science = (await read()).find((g: any) => g.subject === "SCIENCE");
    expect(science).toMatchObject({ homeworkAverage: 50 });
    expect(science.average ?? science.assignmentsAvg ?? null).toBeNull();
  });
});

describe("progress report averages", () => {
  it("gives no 0%, no F and no overall average to a student whose only marks are homework", async () => {
    rows = [work(85, "2026-02-10T23:59:59Z")];
    const data = await progress();
    expect(data.subjects[0]).toMatchObject({ assignmentsAvg: null, gradeLetter: "—" });
    expect(data.overallAvg).toBeNull();
  });

  it("does not pull the overall average down with a subject that has no assignment marks", async () => {
    db.assignmentSubmission.findMany.mockResolvedValue([assignment(90)]);
    rows = [work(50, "2026-02-10T23:59:59Z", {}, "SCIENCE")];
    expect((await progress()).overallAvg).toBe(90);
  });

  it("counts only assignment scores a teacher verified, as the report card does", async () => {
    db.assignmentSubmission.findMany.mockResolvedValue([assignment(60), assignment(100, { aiGrade: 100, gradedBy: null })]);
    expect((await progress()).subjects[0].assignmentsAvg).toBe(60);
  });
});
