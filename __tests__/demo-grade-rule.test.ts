import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ student: null as any, work: null as any, homework: vi.fn(), progress: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: {
  student: { findUnique: async () => db.student }, scheduledWork: { findUnique: async () => db.work, findFirst: async () => ({ id: "w" }) },
  enrollment: { findUnique: async () => ({ id: "e" }) }, homework: { findMany: db.homework },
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
beforeEach(() => {
  vi.clearAllMocks(); db.homework.mockResolvedValue([]);
  db.student = { id: "s", currentGrade: 4, deletedAt: null, user: { schoolId: SCHOOL, name: "P" }, academicEnrollments: [], enrollments: [seat("four", 4), seat("nine", 9), seat("club", null)] };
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
});
