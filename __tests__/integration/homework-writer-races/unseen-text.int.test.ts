import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PrismaClient } from "@prisma/client";

// HR-1: a grade must belong to the text the teacher read. The page sends the hand-in time it showed.
vi.mock("@/lib/auth", () => ({ requireRole: async () => ({ id: "teacher-A", role: "TEACHER", schoolId: "school-A" }) }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: "school-A" }) }));
vi.mock("@/lib/assignment-notifications", () => ({ notifyAssignmentGraded: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/notifications/inboxService", () => ({ createInboxNotification: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/push/sendPush", () => ({ sendPushToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/guardian/sms-service", () => ({ sendGuardianSMS: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/autonomous/signals/productSignalService", () => ({ logProductSignal: vi.fn().mockResolvedValue(undefined) }));

let admitted = false;
try { const url = new URL(process.env.DATABASE_URL ?? ""); admitted = process.env.LL_HOMEWORK_WRITER_DB_TEST === "1" && url.hostname === "127.0.0.1" && url.port === "55432" && /^\/homework_writer_[a-z0-9]+_\d+$/.test(url.pathname) && url.searchParams.get("connection_limit") === "1"; } catch { /* Local only. */ }
if (process.env.LL_HOMEWORK_WRITER_DB_TEST === "1" && !admitted) throw Error("Unseen-text cases require their own loopback database and connection_limit=1");

const key = { assignmentId: "assignment", studentId: "profile-A" };
const read = new Date(Date.now() - 3_600_000);

describe.skipIf(!admitted)("a grade belongs to the text the teacher read (HR-1)", () => {
  let db: PrismaClient;
  let id: string;
  beforeAll(async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw Error("External fetch forbidden"); }));
    ({ prisma: db } = await import("@/lib/db"));
    await db.school.create({ data: { id: "school-A", name: "Synthetic A" } });
    await db.user.create({ data: { id: "teacher-A", role: "TEACHER", schoolId: "school-A", email: "teacher-A@example.invalid" } });
    await db.class.create({ data: { id: "class-A", schoolId: "school-A", teacherId: "teacher-A", name: "Synthetic", subject: "MATH" } });
    await db.user.create({ data: { id: "student-A", role: "STUDENT", schoolId: "school-A", email: "student-A@example.invalid" } });
    await db.student.create({ data: { id: "profile-A", userId: "student-A", currentGrade: 4 } });
    await db.enrollment.create({ data: { studentId: "profile-A", classId: "class-A" } });
    await db.assignment.create({ data: { id: "assignment", classId: "class-A", title: "Synthetic", points: 100 } });
    await db.homework.create({ data: { id: "homework", classId: "class-A", title: "Synthetic", createdById: "teacher-A" } });
  }, 60_000);
  beforeEach(async () => {
    await db.assignmentSubmission.deleteMany();
    ({ id } = await db.assignmentSubmission.create({ data: { ...key, content: "Text the teacher read", turnedInAt: read, aiGrade: 90, aiFeedback: "For the old text", aiGradedAt: read } }));
  });
  afterAll(async () => { await db?.$disconnect(); vi.unstubAllGlobals(); });

  const studentReplaces = async () => {
    const { recordStudentSubmission } = await import("@/lib/assignments/recordSubmission");
    expect((await recordStudentSubmission({ user: { id: "student-A", schoolId: "school-A" }, ...key, content: "Text the teacher never saw" })).ok).toBe(true);
  };
  const request = (method: string, body: object) => new NextRequest("http://localhost/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, seenTurnedInAt: read.toISOString() }) });
  const routes: [string, () => Promise<Response>][] = [
    ["submissions/[submissionId]/grade", async () => (await import("@/app/api/teacher/assignments/submissions/[submissionId]/grade/route")).POST(request("POST", { grade: 80, feedback: "Good" }), { params: { submissionId: id } })],
    ["[id]/grade", async () => (await import("@/app/api/teacher/assignments/[id]/grade/route")).PATCH(request("PATCH", { grade: 80, feedback: "Good" }), { params: { id } })],
  ];

  it.each(routes)("%s refuses a grade when the student replaced the text after the teacher opened it", async (_name, grade) => {
    await studentReplaces();
    const response = await grade();
    expect(await db.assignmentSubmission.findUniqueOrThrow({ where: { id } })).toMatchObject({ content: "Text the teacher never saw", score: null, teacherApproved: false });
    expect(response.status).toBe(409);
  });
  it.each(routes)("%s saves a grade for the text the teacher read", async (_name, grade) => {
    expect((await grade()).status).toBe(200);
    expect(await db.assignmentSubmission.findUniqueOrThrow({ where: { id } })).toMatchObject({ content: "Text the teacher read", score: 80, teacherApproved: true });
  });
  it("an AI suggestion for the old text is not approved onto text saved a moment later", async () => {
    const { POST } = await import("@/app/api/teacher/assignments/submissions/[submissionId]/approve/route");
    const find = db.assignmentSubmission.findUnique.bind(db.assignmentSubmission);
    const spy = vi.spyOn(db.assignmentSubmission, "findUnique").mockImplementationOnce((async (args: Parameters<typeof find>[0]) => { const row = await find(args); await studentReplaces(); return row; }) as never);
    const response = await POST(request("POST", { expectedMark: 90 }), { params: { submissionId: id } });
    spy.mockRestore();
    expect(await db.assignmentSubmission.findUniqueOrThrow({ where: { id } })).toMatchObject({ content: "Text the teacher never saw", score: null, teacherApproved: false });
    expect(response.status).toBe(409);
  });

  describe("homework questions", () => {
    const answers = ["The answers the teacher read"], replaced = ["Answers the teacher never saw"];
    const pupilReplaces = () => db.homeworkSubmission.update({ where: { id: "sent" }, data: { answers: replaced, submittedAt: new Date() } });
    beforeEach(async () => {
      await db.grade.deleteMany(); await db.homeworkSubmission.deleteMany();
      await db.homeworkSubmission.create({ data: { id: "sent", homeworkId: "homework", studentId: "profile-A", answers, submittedAt: read, aiScore: 90, aiFeedback: { feedback: "For the old answers" } } });
    });
    const head = async () => (await (await import("@/lib/gam/officialRevision")).loadOfficialHead(db as never, "school-A", "sent"))?.id ?? null;
    const mark = async () => (await import("@/app/api/homework/grade/route")).POST(request("POST", { submissionId: "sent", teacherScore: 80, teacherNotes: null, expectedTeacherScore: null, expectedRevision: await head() }));
    const review = async () => (await import("@/app/api/homework/review/route")).POST(request("POST", { submissionId: "sent" }));
    const sent = () => db.homeworkSubmission.findUniqueOrThrow({ where: { id: "sent" } });

    it.each([["a mark", mark], ["a review", review]])("%s is refused when the student replaced the answers", async (_name, save) => {
      await pupilReplaces();
      const response = await save();
      expect([response.status, (await response.json()).code]).toEqual([409, "WORK_CHANGED"]);
      expect(await sent()).toMatchObject({ answers: replaced, teacherScore: null, aiReviewed: false });
      expect(await db.grade.count()).toBe(0);
    });
    it("a review and a mark are saved for the answers the teacher read", async () => {
      expect((await review()).status).toBe(200);
      expect((await mark()).status).toBe(200);
      expect(await sent()).toMatchObject({ answers, teacherScore: 80, aiReviewed: true });
      expect(await db.grade.findFirstOrThrow()).toMatchObject({ percent: 80 });
    });
  });
});
