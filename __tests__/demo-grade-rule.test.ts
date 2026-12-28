import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ student: null as any, work: null as any, homework: vi.fn(), progress: vi.fn(), one: vi.fn(), write: vi.fn() }));
const signedIn = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ requireUser: signedIn, requireRole: signedIn }));
vi.mock("@/lib/tenant", () => ({ requireTenant: async () => ({ schoolId: "demo-world-school-a" }) }));
vi.mock("@/lib/assignments/targeting", () => ({ getAssignmentTargetStudentIds: async () => [] }));
vi.mock("@/lib/db", () => ({ prisma: {
  student: { findUnique: async () => db.student, findFirst: async () => db.student }, assignment: { findUnique: async () => ({ id: "a", classId: "nine", Class: { id: "nine", schoolId: "demo-world-school-a", gradeLevel: 9, School: { name: "A" } }, submissions: [] }) },
  homeworkSubmission: { createMany: db.write, updateMany: db.write }, assignmentSubmission: { createMany: db.write, updateMany: db.write }, $transaction: async (run: any) => run({ homework: { findFirst: db.one }, homeworkSubmission: { createMany: db.write, updateMany: db.write }, assignmentSubmission: { createMany: db.write, updateMany: db.write, findUnique: async () => null } }), scheduledWork: { findUnique: async () => db.work, findFirst: async () => ({ id: "w" }) },
  enrollment: { findUnique: async () => ({ id: "e" }), findFirst: async () => ({ id: "e" }) }, homework: { findMany: db.homework, findFirst: db.one },
  studentProgress: { findUnique: db.progress, createMany: db.progress, updateMany: db.progress }, curriculumContent: { findUnique: async () => db.work.content },
} }));
import { demoGradeAllows, demoGradeLimit } from "@/lib/demo/gradeRule";
import { loadStudentEnrollmentScope } from "@/lib/student/enrollmentReadModel";
import { completeScheduledLesson } from "@/lib/student/completeScheduledLesson";
import { completeTeacherLesson } from "@/lib/student/completeTeacherLesson";
import { resolveScheduledLessonContext } from "@/lib/student/resolveScheduledLessonContext";
import { listStudentHomework } from "@/lib/homework/classWork";

const SCHOOL = "demo-world-school-a", pupil = { id: "u", schoolId: SCHOOL };
const seat = (id: string, gradeLevel: number | null) => ({ classId: id, Class: { id, name: id, subject: "MATH", gradeLevel, schoolId: SCHOOL, Teacher: null, School: { name: "A" } } });
/** A database with one homework, of the Grade 9 class. It answers only a question that lets that class through. */
const grade9Homework = async ({ where }: any) => { const limit = where.Class?.OR?.map((c: any) => c.gradeLevel); return limit && !limit.includes(9) ? null : { id: "h", classId: "nine", questions: [], submissions: [], Class: { name: "Nine", School: { name: "A" }, enrollments: [{ id: "e" }] } }; };
beforeEach(() => {
  vi.clearAllMocks(); signedIn.mockResolvedValue({ id: "u", schoolId: SCHOOL, role: "STUDENT" }); db.one.mockImplementation(grade9Homework); db.write.mockResolvedValue({ count: 0 }); db.homework.mockResolvedValue([]);
  db.student = { id: "s", userId: "u", currentGrade: 4, deletedAt: null, user: { schoolId: SCHOOL, name: "P" }, academicEnrollments: [], enrollments: [seat("four", 4), seat("nine", 9), seat("club", null)] };
  db.work = { id: "w", classId: "four", class: { id: "four", schoolId: SCHOOL, School: { name: "A" } }, content: { contentId: "c", grade: 9, subject: "MATH", payload: {}, deliveryProfile: null, teacherCreated: true, editReviewStatus: "APPROVED", visibility: "school_wide", schoolId: SCHOOL } };
});
describe("the showcase grade rule", () => {
  it("limits only the two showcase schools, and a pupil without a grade sees nothing", () => {
    expect([demoGradeLimit(SCHOOL, 4), demoGradeLimit("demo-world-school-b", 9), demoGradeLimit(SCHOOL, null), demoGradeLimit("school-cha", 4), demoGradeLimit(null, 4)]).toEqual([4, 9, -1, null, null]);
    expect([demoGradeAllows(SCHOOL, 4, 4), demoGradeAllows(SCHOOL, 4, 9), demoGradeAllows(SCHOOL, 4, null), demoGradeAllows(SCHOOL, null, null), demoGradeAllows("other", 4, 9)]).toEqual([true, false, false, false, true]);
  });
  it("leaves out a class of another grade, so its timetable, schedule and work are not shown", async () => {
    expect((await loadStudentEnrollmentScope(pupil))?.classes.map((c) => c.classId)).toEqual(["four", "club"]);
    expect((await loadStudentEnrollmentScope({ ...pupil, schoolId: SCHOOL }, "nine"))?.classes).toEqual([]);
  });
  it("lists homework from classes of the pupil's grade only", async () => {
    await listStudentHomework({ id: "s", schoolId: SCHOOL, currentGrade: 4 });
    expect(db.homework.mock.calls[0][0].where.Class.OR).toEqual([{ gradeLevel: null }, { gradeLevel: 4 }]);
    await listStudentHomework({ id: "s", schoolId: "school-1", currentGrade: 4 });
    expect(db.homework.mock.calls[1][0].where.Class).not.toHaveProperty("OR");
  });
  it.each([
    ["finishing it, online or when an offline copy is sent", () => completeScheduledLesson({ user: pupil as any, scheduledWorkId: "w", exitTicketAnswers: [] })],
    ["finishing a teacher's lesson", () => completeTeacherLesson(pupil as any, "c")],
    ["its quiz", () => resolveScheduledLessonContext(pupil, "w")],
  ])("another grade's lesson looks missing and nothing is written: %s", async (_name, act) => {
    await expect(act()).rejects.toMatchObject({ status: 404, message: "Not found" });
    expect(db.progress).not.toHaveBeenCalled();
  });
  const json = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const form = (fields: Record<string, string>) => { const data = new FormData(); for (const [k, v] of Object.entries(fields)) data.set(k, v); return new Request("http://x/api", { method: "POST", body: data }); };
  it.each<[string, () => Promise<Response>]>([
    ["opening homework", async () => (await import("@/app/api/homework/[id]/route")).GET(new Request("http://x"), { params: { id: "h" } })],
    ["handing homework in from its page", async () => (await import("@/app/api/homework/[id]/route")).POST(json({ answers: ["a"] }), { params: { id: "h" } })],
    ["handing homework in by id", async () => (await import("@/app/api/homework/submit/route")).POST(json({ homeworkId: "h", answers: ["a"] }))],
    ["the old homework form", async () => (await import("@/app/api/student/homework/submit/route")).POST(form({ homeworkId: "h", answer_0: "a" }) as any)],
    ["the old homework page form", async () => (await import("@/app/api/student/homework/[id]/submit/route")).POST(form({ "answer-0": "a" }) as any, { params: { id: "h" } } as any)],
    ["handing an assignment in", async () => (await import("@/app/api/student/assignments/[id]/submit/route")).POST(json({ content: "my work" }) as any, { params: { id: "a" } })],
    ["the answers to a problem set", async () => (await import("@/app/api/student/work/[scheduledWorkId]/problem-answer/[problemSetId]/route")).GET(new Request("http://x") as any, { params: Promise.resolve({ scheduledWorkId: "w", problemSetId: "p" }) })],
  ])("another grade's work looks missing by its direct address: %s", async (_name, open) => {
    db.work = { ...db.work, class: { schoolId: SCHOOL }, progress: [], content: { ...db.work.content, status: "published" } };
    expect((await open()).status).toBe(404); expect(db.write).not.toHaveBeenCalled();
    // The same address opens for a pupil of that grade, so it is the grade that closed it.
    db.student = { ...db.student, currentGrade: 9, enrollments: [{ classId: "nine" }] };
    expect((await open()).status).not.toBe(404);
  });
  it("the two writers refuse it themselves, so a new route cannot forget the rule", async () => {
    const { recordHomeworkSubmission } = await import("@/lib/homework/recordSubmission"), { recordStudentSubmission } = await import("@/lib/assignments/recordSubmission");
    await expect(recordHomeworkSubmission({ homeworkId: "h", studentId: "s", pupil: { schoolId: SCHOOL, currentGrade: 4 }, answers: ["a"] })).rejects.toMatchObject({ status: 404 });
    expect(db.write).not.toHaveBeenCalled();
    await recordStudentSubmission({ user: pupil, assignmentId: "a", studentId: "s", currentGrade: 4, content: "x" });
    expect(db.write.mock.calls.at(-1)![0].where.Assignment.Class.OR).toEqual([{ gradeLevel: null }, { gradeLevel: 4 }]);
  });
});
