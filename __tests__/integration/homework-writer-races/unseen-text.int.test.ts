import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { Prisma, type PrismaClient } from "@prisma/client";

import { assignmentWork, homeworkWork } from "@/lib/gam/seenWork";

// HR-1: a grade must belong to the text the teacher read. The page sends back the name of the work it showed.
const grader = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("@/lib/ai/routedCompletion", () => ({ routedCompletion: grader.call }));
vi.mock("@/lib/agents/moderation", () => ({ moderateText: async () => ({ verdict: "SAFE" }) }));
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

  /** At the hand-in time of the old text when `writtenAt` is given: a device sends its own time. */
  const studentReplaces = async (writtenAt?: Date) => {
    const { recordStudentSubmission } = await import("@/lib/assignments/recordSubmission");
    expect((await recordStudentSubmission({ user: { id: "student-A", schoolId: "school-A" }, ...key, currentGrade: null, content: "Text the teacher never saw", writtenAt })).ok).toBe(true);
  };
  const request = (method: string, body: object) => new NextRequest("http://localhost/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seenWork: assignmentWork({ turnedInAt: read, content: "Text the teacher read" }), ...body }) });
  const routes: [string, () => Promise<Response>][] = [
    ["submissions/[submissionId]/grade", async () => (await import("@/app/api/teacher/assignments/submissions/[submissionId]/grade/route")).POST(request("POST", { grade: 80, feedback: "Good" }), { params: { submissionId: id } })],
    ["[id]/grade", async () => (await import("@/app/api/teacher/assignments/[id]/grade/route")).PATCH(request("PATCH", { grade: 80, feedback: "Good" }), { params: { id } })],
  ];

  it.each(routes.flatMap(([name, grade]) => ([["later", undefined], ["at the same hand-in time", read]] as const).map(([when, at]) => [name, when, grade, at] as const)))("%s refuses a grade when the student replaced the text %s", async (_name, _when, grade, at) => {
    await studentReplaces(at);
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
    const key = { homeworkId: "homework", studentId: "profile-A" }, seenWork = homeworkWork({ submittedAt: read, answers });
    const hand = async (value: string[], writtenAt?: Date) => (await import("@/lib/homework/recordSubmission")).recordHomeworkSubmission({ ...key, pupil: { schoolId: "school-A", currentGrade: null }, answers: value, writtenAt });
    const start = (extra: object = {}) => db.homeworkSubmission.create({ data: { id: "sent", ...key, answers, submittedAt: read, aiScore: 90, aiFeedback: { feedback: "For the old answers" }, ...extra } });
    const ungraded = () => db.homeworkSubmission.update({ where: { id: "sent" }, data: { aiScore: null, aiFeedback: Prisma.DbNull } });
    const says = (overallScore: number) => ({ content: JSON.stringify({ overallScore, overallFeedback: "ok", questions: [] }) });
    beforeEach(async () => { grader.call.mockReset(); await db.grade.deleteMany(); await db.homeworkSubmission.deleteMany(); await start(); });
    const head = async () => (await (await import("@/lib/gam/officialRevision")).loadOfficialHead(db as never, "school-A", "sent"))?.id ?? null;
    const mark = async (seen = seenWork) => (await import("@/app/api/homework/grade/route")).POST(request("POST", { submissionId: "sent", teacherScore: 80, teacherNotes: null, expectedTeacherScore: null, expectedRevision: await head(), seenWork: seen }));
    const review = async (seen = seenWork) => (await import("@/app/api/homework/review/route")).POST(request("POST", { submissionId: "sent", seenWork: seen }));
    const sent = () => db.homeworkSubmission.findUniqueOrThrow({ where: { id: "sent" } });

    it.each([["a mark", mark, undefined], ["a review", review, undefined], ["a mark, at the same hand-in time", mark, read], ["a review, at the same hand-in time", review, read]] as const)("%s is refused when the student replaced the answers", async (_name, save, at) => {
      expect((await hand(replaced, at)).ok).toBe(true);
      const response = await save();
      expect([response.status, (await response.json()).code]).toEqual([409, "WORK_CHANGED"]);
      expect(await sent()).toMatchObject({ answers: replaced, teacherScore: null, aiReviewed: false, aiScore: null, aiFeedback: null });
      expect(await db.grade.count()).toBe(0);
      expect(grader.call).not.toHaveBeenCalled();
    });
    it("a mark is refused when the answers change between its read and its write", async () => {
      const find = db.homeworkSubmission.findUnique.bind(db.homeworkSubmission);
      const spy = vi.spyOn(db.homeworkSubmission, "findUnique").mockImplementationOnce((async (args: Parameters<typeof find>[0]) => { const row = await find(args); await hand(replaced, read); return row; }) as never);
      const response = await mark(); spy.mockRestore();
      expect(response.status).toBe(409);
      expect(await sent()).toMatchObject({ answers: replaced, teacherScore: null });
      expect(await db.grade.count()).toBe(0);
    });
    it("a review and a mark are saved for the answers the teacher read", async () => {
      expect((await review()).status).toBe(200);
      expect((await mark()).status).toBe(200);
      expect(await sent()).toMatchObject({ answers, teacherScore: 80, aiReviewed: true });
      expect(await db.grade.findFirstOrThrow()).toMatchObject({ percent: 80 });
    });
    it("a slow review never touches the finished review of newer answers", async () => {
      await ungraded();
      let release!: (value: unknown) => void, started!: () => void;
      const waiting = new Promise<void>((done) => { started = done; });
      grader.call.mockImplementationOnce(() => { started(); return new Promise((done) => { release = done; }); }).mockResolvedValueOnce(says(55));
      const first = review(); await waiting;
      expect((await hand(replaced, read)).ok).toBe(true);
      const second = await review(homeworkWork(await sent()));
      expect(second.status).toBe(200);
      release(says(95));
      const late = await first;
      expect([late.status, (await late.json()).code]).toEqual([409, "WORK_CHANGED"]);
      expect(await sent()).toMatchObject({ answers: replaced, aiScore: 55, aiReviewed: true });
      expect(grader.call).toHaveBeenCalledTimes(2);
    });
    it.each([["reviewed", { aiReviewed: true, aiScore: 60 }], ["marked", { teacherScore: 70 }]])("a suggestion that comes back late never changes the same answers once they are %s", async (_name, finished) => {
      await ungraded();
      grader.call.mockImplementationOnce(async () => { await db.homeworkSubmission.update({ where: { id: "sent" }, data: finished }); return says(95); });
      await expect((await import("@/lib/ai/homework-grader")).HomeworkGrader.gradeSubmission("sent")).rejects.toMatchObject({ code: "WORK_CHANGED" });
      expect(await sent()).toMatchObject({ aiScore: null, answers, ...finished });
    });
    it("a score from a marking guide never changes reviewed work", async () => {
      await db.homeworkSubmission.update({ where: { id: "sent" }, data: { aiReviewed: true, aiScore: 60 } });
      await db.homework.update({ where: { id: "homework" }, data: { rubricJson: { questions: [{ question: "Why?", maxPoints: 10, keyPoints: ["teacher answers"] }] } } });
      await expect((await import("@/lib/ai/rubric-generator")).gradeSubmissionWithRubric("sent")).rejects.toMatchObject({ code: "WORK_CHANGED" });
      expect(await sent()).toMatchObject({ aiScore: 60, aiReviewed: true });
      await db.homework.update({ where: { id: "homework" }, data: { rubricJson: Prisma.DbNull } });
    });
    it("a grader that reads newer answers than the teacher did makes no call", async () => {
      await ungraded(); await hand(replaced, read);
      await expect((await import("@/lib/ai/homework-grader")).HomeworkGrader.suggest("sent", seenWork)).rejects.toMatchObject({ code: "WORK_CHANGED" });
      expect(grader.call).not.toHaveBeenCalled();
    });

    describe("handing in again", () => {
      it.each([["marked", { teacherScore: 70 }], ["reviewed", { aiReviewed: true }]])("%s homework keeps its answers and its result", async (_name, extra) => {
        await db.homeworkSubmission.update({ where: { id: "sent" }, data: extra });
        for (const at of [undefined, new Date()]) expect(await hand(replaced, at)).toMatchObject({ ok: false, refusal: "marked" });
        expect(await sent()).toMatchObject({ answers, aiScore: 90, submittedAt: read, ...extra });
        expect(await hand(answers)).toMatchObject({ ok: true });
        // The database may give the parts of an answer back in another order. It is still the same answer.
        await db.homeworkSubmission.update({ where: { id: "sent" }, data: { answers: [{ text: "Same", number: 1 }] } });
        expect(await hand([{ number: 1, text: "Same" }] as never)).toMatchObject({ ok: true });
        expect(await hand([{ number: 2, text: "Same" }] as never)).toMatchObject({ ok: false, refusal: "marked" });
      });
      it("new answers clear the suggestion that was for the old ones", async () => {
        expect(await hand(replaced)).toMatchObject({ ok: true, submission: { answers: replaced, aiScore: null, aiFeedback: null } });
      });
      it("older offline answers never replace newer ones, and a device clock ahead of time counts as now", async () => {
        expect(await hand(replaced, new Date(read.getTime() - 1))).toMatchObject({ ok: false, refusal: "newer" });
        const before = Date.now(), ahead = await hand(replaced, new Date(before + 86_400_000));
        expect(ahead.ok && ahead.submission.submittedAt.getTime()).toBeLessThanOrEqual(Date.now());
      });
      it("the first hand-in is stored once, however many arrive together", async () => {
        await db.homeworkSubmission.deleteMany();
        const all = await Promise.all([hand(["one"]), hand(["two"]), hand(["three"])]);
        expect(all.every((result) => result.ok)).toBe(true);
        expect(await db.homeworkSubmission.count()).toBe(1);
      });
    });
  });
});
